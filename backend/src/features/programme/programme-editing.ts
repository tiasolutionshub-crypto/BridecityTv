import { db } from '../../shared/database';
import {
  ProgrammePermissionError
} from './programme-authorization';
import {
  validateProgrammeEdit
} from './programme-edit-validation';
import type {
  ProgrammeDraftInput
} from './programme-validation';

export class ProgrammeNotFoundError extends Error {
  constructor() {
    super('Programme not found');
    this.name = 'ProgrammeNotFoundError';
  }
}

export class ProgrammeNotEditableError extends Error {
  constructor() {
    super('Programme is not editable');
    this.name = 'ProgrammeNotEditableError';
  }
}

export interface EditedProgramme {
  id: string;
  moderatorId: string;
  status: 'draft';
}

interface ProgrammeRow {
  id: string;
  moderator_id: string;
  title: string;
  description: string;
  category: string | null;
  starts_at: Date;
  ends_at: Date;
  timezone: string;
  capacity: number | null;
  visibility: 'public' | 'private';
  access_policy: 'open_guest' | 'registration' | 'invite_only';
  admission_policy: 'automatic' | 'waiting_room';
  status: string;
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function editProgrammeDraft(
  actorId: string,
  programmeId: string,
  changes: unknown
): Promise<EditedProgramme> {
  if (
    typeof actorId !== 'string' ||
    !UUID_PATTERN.test(actorId)
  ) {
    throw new ProgrammePermissionError();
  }

  if (
    typeof programmeId !== 'string' ||
    !UUID_PATTERN.test(programmeId)
  ) {
    throw new ProgrammeNotFoundError();
  }

  const client = await db.connect();

  try {
    await client.query('BEGIN');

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
      [actorId]
    );

    if (permission.rowCount !== 1) {
      throw new ProgrammePermissionError();
    }

    const existing = await client.query<ProgrammeRow>(
      `SELECT
         id, moderator_id, title, description,
         category, starts_at, ends_at, timezone,
         capacity, visibility, access_policy,
         admission_policy, status
       FROM public.programmes
       WHERE id = $1
       FOR UPDATE`,
      [programmeId]
    );

    const programme = existing.rows[0];

    if (!programme) {
      throw new ProgrammeNotFoundError();
    }

    if (programme.moderator_id !== actorId) {
      throw new ProgrammePermissionError();
    }

    if (programme.status !== 'draft') {
      throw new ProgrammeNotEditableError();
    }

    const current: ProgrammeDraftInput = {
      title: programme.title,
      description: programme.description,
      category: programme.category,
      startsAt: programme.starts_at,
      endsAt: programme.ends_at,
      timezone: programme.timezone,
      capacity: programme.capacity,
      visibility: programme.visibility,
      accessPolicy: programme.access_policy,
      admissionPolicy: programme.admission_policy
    };

    const validated = validateProgrammeEdit(
      current,
      changes
    );

    const updated = await client.query<{
      id: string;
      moderator_id: string;
      status: 'draft';
    }>(
      `WITH previous AS (
         SELECT to_jsonb(p) AS snapshot
         FROM public.programmes AS p
         WHERE p.id = $1
       ),
       changed AS (
         UPDATE public.programmes
         SET
           title = $2,
           description = $3,
           category = $4,
           starts_at = $5,
           ends_at = $6,
           timezone = $7,
           capacity = $8,
           visibility = $9,
           access_policy = $10,
           admission_policy = $11,
           updated_at = NOW()
         WHERE id = $1
           AND moderator_id = $12
           AND status = 'draft'
         RETURNING *
       ),
       audited AS (
         INSERT INTO public.programme_change_events (
           programme_id,
           actor_id,
           action,
           before_state,
           after_state
         )
         SELECT
           changed.id,
           $12,
           'updated',
           previous.snapshot,
           to_jsonb(changed.*)
         FROM changed
         CROSS JOIN previous
         RETURNING id
       )
       SELECT
         changed.id,
         changed.moderator_id,
         changed.status,
         (SELECT count(*) FROM audited) AS audit_count
       FROM changed`,
      [
        programmeId,
        validated.title,
        validated.description,
        validated.category,
        validated.startsAt,
        validated.endsAt,
        validated.timezone,
        validated.capacity,
        validated.visibility,
        validated.accessPolicy,
        validated.admissionPolicy,
        actorId
      ]
    );

    const result = updated.rows[0] as
      | {
          id: string;
          moderator_id: string;
          status: 'draft';
          audit_count: string;
        }
      | undefined;

    if (!result || result.audit_count !== '1') {
      throw new Error(
        'Programme update or audit creation failed'
      );
    }

    await client.query('COMMIT');

    return {
      id: result.id,
      moderatorId: result.moderator_id,
      status: result.status
    };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
