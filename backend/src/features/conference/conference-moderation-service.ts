import { db } from '../../shared/database';
import {
  requireApprovedModerator
} from '../programme/programme-authorization';

export class ConferenceModerationError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string
  ) {
    super(message);
    this.name = 'ConferenceModerationError';
  }
}

export async function listWaitingAdmissions(
  moderatorId: string,
  roomId: string
) {
  await requireApprovedModerator(moderatorId);

  const result = await db.query(
    `SELECT
       ca.id,
       ca.display_name AS "displayName",
       ca.role,
       ca.status
     FROM public.conference_admissions ca
     JOIN public.conference_rooms cr
       ON cr.id = ca.room_id
     JOIN public.programmes p
       ON p.id = cr.programme_id
     JOIN public.programme_sessions ps
       ON ps.id = cr.programme_session_id
      AND ps.programme_id = p.id
     WHERE ca.room_id = $1
       AND p.moderator_id = $2
       AND p.status = 'published'
       AND ps.status IN ('scheduled', 'live')
       AND ps.ends_at > NOW()
       AND ca.status = 'waiting'
       AND cr.status <> 'ended'
     ORDER BY ca.id`,
    [roomId, moderatorId]
  );

  return result.rows;
}

export async function decideConferenceAdmission(
  moderatorId: string,
  roomId: string,
  admissionId: string,
  decision: 'admitted' | 'denied'
) {
  await requireApprovedModerator(moderatorId);

  const client = await db.connect();

  try {
    await client.query('BEGIN');

    const result = await client.query<{
      id: string;
      status: string;
    }>(
      `UPDATE public.conference_admissions ca
       SET status = $4,
           decided_by = $2,
           decided_at = NOW()
       FROM public.conference_rooms cr,
            public.programmes p,
            public.programme_sessions ps
       WHERE ca.id = $3
         AND ca.room_id = $1
         AND cr.id = ca.room_id
         AND p.id = cr.programme_id
         AND ps.id = cr.programme_session_id
         AND ps.programme_id = p.id
         AND p.moderator_id = $2
         AND p.status = 'published'
         AND ps.status IN ('scheduled', 'live')
         AND ps.ends_at > NOW()
         AND cr.status <> 'ended'
         AND ca.status = 'waiting'
       RETURNING ca.id, ca.status`,
      [roomId, moderatorId, admissionId, decision]
    );

    const admission = result.rows[0];

    if (!admission) {
      throw new ConferenceModerationError(
        404,
        'Waiting admission not found or permission denied'
      );
    }

    if (decision === 'admitted') {
      await client.query(
        `INSERT INTO public.conference_media_permissions (
           admission_id,
           can_publish_audio,
           can_publish_video,
           can_share_screen,
           can_send_data,
           updated_by
         )
         VALUES ($1, true, true, false, true, $2)
         ON CONFLICT (admission_id)
         DO UPDATE SET
           can_publish_audio = true,
           can_publish_video = true,
           can_share_screen = false,
           can_send_data = true,
           updated_by = EXCLUDED.updated_by,
           updated_at = NOW()`,
        [admissionId, moderatorId]
      );
    }

    await client.query('COMMIT');

    return admission;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function listAdmittedParticipants(
  moderatorId: string,
  roomId: string
) {
  await requireApprovedModerator(moderatorId);

  const result = await db.query(
    `SELECT
       ca.id AS "admissionId",
      COALESCE(
        ca.user_id::text,
        'guest-' || ca.id::text
      ) AS "participantIdentity",
       ca.display_name AS "displayName",
       ca.role,
       cmp.can_publish_audio AS "microphoneEnabled",
       cmp.can_publish_video AS "cameraEnabled",
       cmp.can_share_screen AS "screenSharingEnabled"
     FROM public.conference_admissions ca
     JOIN public.conference_rooms cr
       ON cr.id = ca.room_id
     JOIN public.programmes p
       ON p.id = cr.programme_id
     JOIN public.conference_media_permissions cmp
       ON cmp.admission_id = ca.id
     WHERE ca.room_id = $1
       AND p.moderator_id = $2
       AND cr.status = 'open'
       AND ca.status = 'admitted'
       AND ca.role <> 'moderator'
     ORDER BY ca.display_name, ca.id`,
    [roomId, moderatorId]
  );

  return result.rows;
}
