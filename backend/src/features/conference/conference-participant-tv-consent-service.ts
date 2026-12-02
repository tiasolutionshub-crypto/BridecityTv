import { db } from '../../shared/database';
import {
  revokeConferenceTvAdmission
} from './conference-tv-revocation-client';

export type ParticipantTvConsentStatus =
  | 'pending'
  | 'granted'
  | 'declined'
  | 'withdrawn';

export class ParticipantTvConsentError extends Error {
  constructor(
    message: string,
    readonly statusCode: number
  ) {
    super(message);
    this.name = 'ParticipantTvConsentError';
  }
}

type ConsentRow = {
  consent_status: ParticipantTvConsentStatus;
};

export async function setParticipantTvConsent(
  userId: string,
  roomId: string,
  broadcastSessionId: string,
  consent: boolean
): Promise<ParticipantTvConsentStatus> {
  const client = await db.connect();
  let committed = false;

  try {
    await client.query('BEGIN');

    const admission = await client.query<{ id: string }>(
      `SELECT ca.id
       FROM public.conference_admissions ca
       JOIN public.conference_rooms cr
         ON cr.id = ca.room_id
       JOIN public.broadcast_sessions bs
         ON bs.id = $3
       JOIN public.broadcast_requests br
         ON br.id = bs.request_id
       JOIN public.broadcast_authorizations ba
         ON ba.request_id = br.id
       WHERE ca.user_id = $1
         AND ca.room_id = $2
         AND ca.status = 'admitted'
         AND cr.status = 'open'
         AND br.programme_id = cr.programme_id
         AND br.status = 'approved'
         AND ba.revoked_at IS NULL
         AND ba.notes = 'conference-room:' || cr.id::text
         AND bs.ended_at IS NULL
       LIMIT 1`,
      [userId, roomId, broadcastSessionId]
    );

    const admissionId = admission.rows[0]?.id;

    if (!admissionId) {
      throw new ParticipantTvConsentError(
        'Eligible conference admission or broadcast session not found',
        403
      );
    }

    const status: ParticipantTvConsentStatus =
      consent ? 'granted' : 'withdrawn';

    const result = await client.query<ConsentRow>(
      `INSERT INTO public.broadcast_participant_notices
         (
           broadcast_session_id,
           admission_id,
           notice_version,
           acknowledged_at,
           consent_status
         )
       VALUES ($1, $2, 'participant-tv-v1', NOW(), $3)
       ON CONFLICT (broadcast_session_id, admission_id)
       DO UPDATE SET
         acknowledged_at = NOW(),
         consent_status = EXCLUDED.consent_status
       RETURNING consent_status`,
      [broadcastSessionId, admissionId, status]
    );

    await client.query('COMMIT');
    committed = true;

    const savedStatus =
      result.rows[0]?.consent_status ?? status;

    if (savedStatus === 'withdrawn') {
      await revokeConferenceTvAdmission({
        roomId,
        broadcastSessionId,
        participantId: userId
      });
    }

    return savedStatus;
  } catch (error) {
    if (!committed) {
      await client.query('ROLLBACK');
    }
    throw error;
  } finally {
    client.release();
  }
}

export async function hasParticipantTvConsent(
  userId: string,
  roomId: string,
  broadcastSessionId: string
): Promise<boolean> {
  const result = await db.query(
    `SELECT 1
     FROM public.broadcast_participant_notices bpn
     JOIN public.conference_admissions ca
       ON ca.id = bpn.admission_id
     JOIN public.conference_rooms cr
       ON cr.id = ca.room_id
     JOIN public.broadcast_sessions bs
       ON bs.id = bpn.broadcast_session_id
     JOIN public.broadcast_requests br
       ON br.id = bs.request_id
     JOIN public.broadcast_authorizations ba
       ON ba.request_id = br.id
     WHERE ca.user_id = $1
       AND ca.room_id = $2
       AND bpn.broadcast_session_id = $3
       AND ca.status = 'admitted'
       AND cr.status = 'open'
       AND br.programme_id = cr.programme_id
       AND br.status = 'approved'
       AND ba.revoked_at IS NULL
       AND ba.notes = 'conference-room:' || cr.id::text
       AND bs.ended_at IS NULL
       AND bpn.consent_status = 'granted'
     LIMIT 1`,
    [userId, roomId, broadcastSessionId]
  );

  return result.rows.length > 0;
}


export async function getParticipantTvConsentStatus(
  userId: string,
  roomId: string,
  broadcastSessionId: string
): Promise<ParticipantTvConsentStatus> {
  const result = await db.query<{
    consent_status: ParticipantTvConsentStatus | null;
  }>(
    `SELECT bpn.consent_status
     FROM public.conference_admissions ca
     JOIN public.conference_rooms cr
       ON cr.id = ca.room_id
     JOIN public.broadcast_sessions bs
       ON bs.id = $3
     JOIN public.broadcast_requests br
       ON br.id = bs.request_id
     JOIN public.broadcast_authorizations ba
       ON ba.request_id = br.id
     LEFT JOIN public.broadcast_participant_notices bpn
       ON bpn.broadcast_session_id = bs.id
      AND bpn.admission_id = ca.id
     WHERE ca.user_id = $1
       AND ca.room_id = $2
       AND ca.status = 'admitted'
       AND cr.status = 'open'
       AND br.programme_id = cr.programme_id
       AND br.status = 'approved'
       AND ba.revoked_at IS NULL
       AND ba.notes = 'conference-room:' || cr.id::text
       AND bs.ended_at IS NULL
     LIMIT 1`,
    [userId, roomId, broadcastSessionId]
  );

  if (result.rows.length === 0) {
    throw new ParticipantTvConsentError(
      'Eligible conference admission or TV session not found',
      403
    );
  }

  return result.rows[0]?.consent_status ?? 'pending';
}
