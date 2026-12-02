import { db } from '../../shared/database';
import {
  validateProgrammeDraft
} from './programme-validation';
import {
  ProgrammePermissionError
} from './programme-authorization';

export interface CreatedProgramme {
  id: string;
  moderatorId: string;
  status: 'draft';
}

export async function createProgrammeDraft(
  actorId: string,
  input: unknown
): Promise<CreatedProgramme> {
  const data = validateProgrammeDraft(input);

  if (
    typeof actorId !== 'string' ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(actorId)
  ) {
    throw new ProgrammePermissionError();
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

    const created = await client.query<{
      id: string;
      moderator_id: string;
      status: 'draft';
    }>(
      `INSERT INTO public.programmes (
         moderator_id,
         title,
         description,
         category,
         starts_at,
         ends_at,
         timezone,
         capacity,
         visibility,
         access_policy,
         admission_policy,
         status
       )
       VALUES (
         $1, $2, $3, $4, $5, $6,
         $7, $8, $9, $10, $11, 'draft'
       )
       RETURNING id, moderator_id, status`,
      [
        actorId,
        data.title,
        data.description,
        data.category,
        data.startsAt,
        data.endsAt,
        data.timezone,
        data.capacity,
        data.visibility,
        data.accessPolicy,
        data.admissionPolicy
      ]
    );

    const programme = created.rows[0];

    if (!programme) {
      throw new Error('Programme creation failed');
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
         'created',
         NULL,
         (
           SELECT to_jsonb(p)
           FROM public.programmes AS p
           WHERE p.id = $1
         )
       )
       RETURNING id`,
      [programme.id, actorId]
    );

    if (audit.rowCount !== 1) {
      throw new Error('Programme audit creation failed');
    }

    await client.query('COMMIT');

    return {
      id: programme.id,
      moderatorId: programme.moderator_id,
      status: programme.status
    };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
