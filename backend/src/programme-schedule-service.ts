import type { PoolClient } from 'pg';

import { db } from './database';
import { ProgrammePermissionError } from './programme-authorization';
import {
  validateProgrammeEdit
} from './programme-edit-validation';
import type {
  ProgrammeDraftInput
} from './programme-validation';

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const scheduleFields = new Set([
  'startsAt',
  'endsAt',
  'timezone'
]);

export class ProgrammeScheduleError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string
  ) {
    super(message);
    this.name = 'ProgrammeScheduleError';
  }
}

interface ProgrammeScheduleRow extends ProgrammeDraftInput {
  id: string;
  moderator_id: string;
  status: string;
}

export async function reschedulePublishedProgramme(
  moderatorId: string,
  programmeId: string,
  input: unknown
): Promise<{ id: string; status: 'published' }> {
  if (!UUID_PATTERN.test(moderatorId)) {
    throw new ProgrammePermissionError();
  }
  if (!UUID_PATTERN.test(programmeId)) {
    throw new ProgrammeScheduleError(404, 'Programme not found');
  }
  if (
    typeof input !== 'object' ||
    input === null ||
    Array.isArray(input)
  ) {
    throw new ProgrammeScheduleError(
      400,
      'Schedule changes must be an object'
    );
  }

  const changes = input as Record<string, unknown>;
  const keys = Object.keys(changes);
  if (
    keys.length === 0 ||
    keys.some(key => !scheduleFields.has(key))
  ) {
    throw new ProgrammeScheduleError(
      400,
      'Only startsAt, endsAt, and timezone may be changed'
    );
  }

  const client = await db.connect();
  let transactionOpen = false;

  try {
    await client.query('BEGIN');
    transactionOpen = true;

    const permission = await client.query(
      `SELECT u.id
       FROM public.users AS u
       JOIN public.platform_roles AS pr
         ON pr.user_id = u.id
       WHERE u.id = $1
         AND u.status = 'active'
         AND u.email_verified_at IS NOT NULL
         AND pr.role = 'approved_moderator'
         AND pr.revoked_at IS NULL
       FOR UPDATE OF u, pr`,
      [moderatorId]
    );
    if (permission.rowCount !== 1) {
      throw new ProgrammePermissionError();
    }

    const existing = await client.query<ProgrammeScheduleRow>(
      `SELECT
         id, moderator_id, status, title, description, category,
         starts_at AS "startsAt", ends_at AS "endsAt", timezone,
         capacity, visibility, access_policy AS "accessPolicy",
         admission_policy AS "admissionPolicy"
       FROM public.programmes
       WHERE id = $1
       FOR UPDATE`,
      [programmeId]
    );
    const programme = existing.rows[0];

    if (!programme) {
      throw new ProgrammeScheduleError(404, 'Programme not found');
    }
    if (programme.moderator_id !== moderatorId) {
      throw new ProgrammePermissionError();
    }
    if (programme.status !== 'published') {
      throw new ProgrammeScheduleError(
        409,
        'Only published programmes can be rescheduled'
      );
    }

    const sessions = await client.query<{
      id: string;
      status: string;
    }>(
      `SELECT id, status
       FROM public.programme_sessions
       WHERE programme_id = $1
       ORDER BY id
       FOR UPDATE`,
      [programmeId]
    );
    if (
      sessions.rows.length !== 1 ||
      sessions.rows[0]?.status !== 'scheduled'
    ) {
      throw new ProgrammeScheduleError(
        409,
        'Rescheduling requires one scheduled programme session'
      );
    }

    const sessionId = sessions.rows[0].id;
    const rooms = await client.query<{
      id: string;
      status: string;
    }>(
      `SELECT id, status
       FROM public.conference_rooms
       WHERE programme_id = $1
         AND programme_session_id = $2
       ORDER BY id
       FOR UPDATE`,
      [programmeId, sessionId]
    );
    if (
      rooms.rows.length === 0 ||
      rooms.rows.some(room => room.status !== 'closed')
    ) {
      throw new ProgrammeScheduleError(
        409,
        'Rescheduling requires all related conference rooms to be closed'
      );
    }

    let validated: ProgrammeDraftInput;
    try {
      validated = validateProgrammeEdit(
        {
          title: programme.title,
          description: programme.description,
          category: programme.category,
          startsAt: programme.startsAt,
          endsAt: programme.endsAt,
          timezone: programme.timezone,
          capacity: programme.capacity,
          visibility: programme.visibility,
          accessPolicy: programme.accessPolicy,
          admissionPolicy: programme.admissionPolicy
        },
        changes
      );
    } catch (error) {
      if (error instanceof Error) {
        throw new ProgrammeScheduleError(400, error.message);
      }
      throw error;
    }

    if (validated.endsAt.getTime() <= Date.now()) {
      throw new ProgrammeScheduleError(
        400,
        'Programme end time must be in the future'
      );
    }

    const before = await client.query<{
      state: unknown;
    }>(
      `SELECT jsonb_build_object(
         'programme', to_jsonb(p),
         'sessions', (
           SELECT jsonb_agg(to_jsonb(ps) ORDER BY ps.id)
           FROM public.programme_sessions AS ps
           WHERE ps.programme_id = p.id
         )
       ) AS state
       FROM public.programmes AS p
       WHERE p.id = $1`,
      [programmeId]
    );

    const updatedProgramme = await client.query(
      `UPDATE public.programmes
       SET starts_at = $3,
           ends_at = $4,
           timezone = $5,
           updated_at = NOW()
       WHERE id = $1
         AND moderator_id = $2
         AND status = 'published'
       RETURNING id, status`,
      [
        programmeId,
        moderatorId,
        validated.startsAt,
        validated.endsAt,
        validated.timezone
      ]
    );
    const updatedSession = await client.query(
      `UPDATE public.programme_sessions
       SET starts_at = $2,
           ends_at = $3,
           updated_at = NOW()
       WHERE id = $1
         AND programme_id = $4
         AND status = 'scheduled'
       RETURNING id`,
      [
        sessionId,
        validated.startsAt,
        validated.endsAt,
        programmeId
      ]
    );
    const result = updatedProgramme.rows[0];

    if (!result || updatedSession.rowCount !== 1) {
      throw new ProgrammeScheduleError(
        409,
        'Programme schedule changed before the update completed'
      );
    }

    const audit = await client.query(
      `INSERT INTO public.programme_change_events (
         programme_id,
         session_id,
         actor_id,
         action,
         before_state,
         after_state
       )
       VALUES (
         $1,
         $2,
         $3,
         'programme_rescheduled',
         $4::jsonb,
         (
           SELECT jsonb_build_object(
             'programme', to_jsonb(p),
             'sessions', (
               SELECT jsonb_agg(to_jsonb(ps) ORDER BY ps.id)
               FROM public.programme_sessions AS ps
               WHERE ps.programme_id = p.id
             )
           )
           FROM public.programmes AS p
           WHERE p.id = $1
         )
       )
       RETURNING id`,
      [
        programmeId,
        sessionId,
        moderatorId,
        JSON.stringify(before.rows[0]?.state ?? null)
      ]
    );

    if (audit.rowCount !== 1) {
      throw new Error('Programme rescheduling audit creation failed');
    }

    await client.query('COMMIT');
    transactionOpen = false;
    return { id: result.id, status: 'published' };
  } catch (error) {
    if (transactionOpen) {
      try {
        await client.query('ROLLBACK');
      } catch (rollbackError) {
        throw new AggregateError(
          [error, rollbackError],
          'Programme rescheduling and rollback both failed'
        );
      }
    }
    throw error;
  } finally {
    client.release();
  }
}
