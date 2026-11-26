import type { PoolClient } from 'pg';

import { db } from './database';
import { ProgrammePermissionError } from './programme-authorization';

export type ProgrammeLifecycleStatus =
  | 'draft'
  | 'published'
  | 'completed'
  | 'cancelled'
  | 'suspended';

const transitions: Record<
  ProgrammeLifecycleStatus,
  readonly ProgrammeLifecycleStatus[]
> = {
  draft: ['cancelled'],
  published: ['completed', 'cancelled', 'suspended'],
  suspended: ['published', 'cancelled'],
  completed: [],
  cancelled: []
};

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class ProgrammeLifecycleError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string
  ) {
    super(message);
    this.name = 'ProgrammeLifecycleError';
  }
}

export function canTransitionProgrammeStatus(
  current: string,
  next: string
): next is ProgrammeLifecycleStatus {
  return (
    current in transitions &&
    transitions[current as ProgrammeLifecycleStatus].includes(
      next as ProgrammeLifecycleStatus
    )
  );
}

async function lockModerator(
  client: PoolClient,
  moderatorId: string
): Promise<void> {
  const result = await client.query(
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

  if (result.rowCount !== 1) {
    throw new ProgrammePermissionError();
  }
}

export async function transitionProgrammeStatus(
  moderatorId: string,
  programmeId: string,
  nextStatus: ProgrammeLifecycleStatus
): Promise<{ id: string; status: ProgrammeLifecycleStatus }> {
  if (!UUID_PATTERN.test(moderatorId)) {
    throw new ProgrammePermissionError();
  }
  if (!UUID_PATTERN.test(programmeId)) {
    throw new ProgrammeLifecycleError(404, 'Programme not found');
  }

  const client = await db.connect();
  let transactionOpen = false;

  try {
    await client.query('BEGIN');
    transactionOpen = true;
    await lockModerator(client, moderatorId);

    const existing = await client.query<{
      id: string;
      moderator_id: string;
      status: string;
    }>(
      `SELECT id, moderator_id, status
       FROM public.programmes
       WHERE id = $1
       FOR UPDATE`,
      [programmeId]
    );
    const programme = existing.rows[0];

    if (!programme) {
      throw new ProgrammeLifecycleError(404, 'Programme not found');
    }
    if (programme.moderator_id !== moderatorId) {
      throw new ProgrammePermissionError();
    }
    if (!canTransitionProgrammeStatus(programme.status, nextStatus)) {
      throw new ProgrammeLifecycleError(
        409,
        `Cannot transition a ${programme.status} programme to ${nextStatus}`
      );
    }

    if (nextStatus === 'completed') {
      const completion = await client.query<{
        session_count: string;
        unfinished_sessions: string;
        room_count: string;
        unfinished_rooms: string;
        sessions_without_rooms: string;
      }>(
        `SELECT
           COUNT(DISTINCT ps.id)::text AS session_count,
           COUNT(DISTINCT ps.id) FILTER (
             WHERE ps.status <> 'ended'
           )::text AS unfinished_sessions,
           COUNT(DISTINCT cr.id)::text AS room_count,
           COUNT(DISTINCT cr.id) FILTER (
             WHERE cr.status <> 'ended'
           )::text AS unfinished_rooms,
           COUNT(DISTINCT ps.id) FILTER (
             WHERE cr.id IS NULL
           )::text AS sessions_without_rooms
         FROM public.programme_sessions AS ps
         LEFT JOIN public.conference_rooms AS cr
           ON cr.programme_session_id = ps.id
          AND cr.programme_id = ps.programme_id
         WHERE ps.programme_id = $1`,
        [programmeId]
      );
      const counts = completion.rows[0];

      if (
        !counts ||
        counts.session_count === '0' ||
        counts.room_count === '0' ||
        counts.unfinished_sessions !== '0' ||
        counts.unfinished_rooms !== '0' ||
        counts.sessions_without_rooms !== '0'
      ) {
        throw new ProgrammeLifecycleError(
          409,
          'A programme can be completed only after every session and conference room has ended'
        );
      }
    }

    const before = await client.query<{ state: unknown }>(
      `SELECT to_jsonb(p) AS state
       FROM public.programmes AS p
       WHERE p.id = $1`,
      [programmeId]
    );
    const updated = await client.query<{
      id: string;
      status: ProgrammeLifecycleStatus;
    }>(
      `UPDATE public.programmes
       SET status = $3,
           updated_at = NOW()
       WHERE id = $1
         AND moderator_id = $2
       RETURNING id, status`,
      [programmeId, moderatorId, nextStatus]
    );
    const changed = updated.rows[0];

    if (!changed) {
      throw new Error('Programme lifecycle transition failed');
    }

    const audit = await client.query(
      `INSERT INTO public.programme_change_events (
         programme_id,
         actor_id,
         action,
         before_state,
         after_state
       )
       VALUES (
         $1,
         $2,
         $3,
         $4::jsonb,
         (
           SELECT to_jsonb(p)
           FROM public.programmes AS p
           WHERE p.id = $1
         )
       )
       RETURNING id`,
      [
        programmeId,
        moderatorId,
        `programme_${nextStatus}`,
        JSON.stringify(before.rows[0]?.state ?? null)
      ]
    );

    if (audit.rowCount !== 1) {
      throw new Error('Programme lifecycle audit creation failed');
    }

    await client.query('COMMIT');
    transactionOpen = false;
    return { id: changed.id, status: changed.status };
  } catch (error) {
    if (transactionOpen) {
      try {
        await client.query('ROLLBACK');
      } catch (rollbackError) {
        throw new AggregateError(
          [error, rollbackError],
          'Programme lifecycle transition and rollback both failed'
        );
      }
    }
    throw error;
  } finally {
    client.release();
  }
}
