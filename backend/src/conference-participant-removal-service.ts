import { RoomServiceClient } from 'livekit-server-sdk';

import { db } from './database';
import { requireApprovedModerator } from './programme-authorization';

export class ConferenceParticipantRemovalError extends Error {
  constructor(
    message: string,
    public readonly statusCode: number = 404
  ) {
    super(message);
    this.name = 'ConferenceParticipantRemovalError';
  }
}

type RemovalTarget = {
  status: 'admitted' | 'removed';
  mediaRoomName: string;
  participantIdentity: string;
};

function createLiveKitClient(): RoomServiceClient {
  const apiKey = process.env.LIVEKIT_API_KEY;
  const apiSecret = process.env.LIVEKIT_API_SECRET;
  const serverUrl = process.env.LIVEKIT_PUBLIC_URL;

  if (!apiKey || !apiSecret || !serverUrl) {
    throw new ConferenceParticipantRemovalError(
      'LiveKit configuration unavailable',
      503
    );
  }

  return new RoomServiceClient(serverUrl, apiKey, apiSecret);
}

export async function removeConferenceParticipant(
  moderatorId: string,
  roomId: string,
  admissionId: string
): Promise<void> {
  await requireApprovedModerator(moderatorId);

  const livekit = createLiveKitClient();
  const lockClient = await db.connect();
  let locked = false;

  try {
    await lockClient.query(
      'SELECT pg_advisory_lock(hashtextextended($1, 0))',
      [admissionId]
    );
    locked = true;

    const targetResult = await lockClient.query<RemovalTarget>(
      `SELECT
         ca.status,
         cr.media_room_name AS "mediaRoomName",
         COALESCE(ca.user_id::text, 'guest-' || ca.id::text) AS "participantIdentity"
       FROM public.conference_admissions ca
       JOIN public.conference_rooms cr
         ON cr.id = ca.room_id
       JOIN public.programmes p
         ON p.id = cr.programme_id
       WHERE ca.id = $3
         AND ca.room_id = $2
         AND p.moderator_id = $1
         AND cr.status = 'open'
         AND ca.status IN ('admitted', 'removed')
         AND ca.role <> 'moderator'
         AND (
           ca.user_id IS NOT NULL
           OR ca.guest_identity_id IS NOT NULL
         )`,
      [moderatorId, roomId, admissionId]
    );
    const target = targetResult.rows[0];

    if (!target) {
      throw new ConferenceParticipantRemovalError(
        'Eligible conference participant not found'
      );
    }

    if (target.status === 'admitted') {
      await lockClient.query('BEGIN');
      try {
        const updated = await lockClient.query(
          `UPDATE public.conference_admissions ca
           SET status = 'removed',
               decided_by = $1,
               decided_at = NOW()
           FROM public.conference_rooms cr,
                public.programmes p
           WHERE ca.id = $3
             AND ca.room_id = $2
             AND cr.id = ca.room_id
             AND p.id = cr.programme_id
             AND p.moderator_id = $1
             AND cr.status = 'open'
             AND ca.status = 'admitted'
             AND ca.role <> 'moderator'
           RETURNING ca.id`,
          [moderatorId, roomId, admissionId]
        );

        if (updated.rowCount !== 1) {
          throw new ConferenceParticipantRemovalError(
            'Participant could not be removed',
            409
          );
        }

        await lockClient.query(
          `INSERT INTO public.conference_moderation_events
             (room_id, target_admission_id, actor_id, action)
           VALUES ($1, $2, $3, 'participant_removed')`,
          [roomId, admissionId, moderatorId]
        );

        await lockClient.query('COMMIT');
      } catch (error) {
        await lockClient.query('ROLLBACK');
        throw error;
      }
    }

    try {
      const participants = await livekit.listParticipants(
        target.mediaRoomName
      );
      const connected = participants.some(
        participant => participant.identity === target.participantIdentity
      );

      if (connected) {
        await livekit.removeParticipant(
          target.mediaRoomName,
          target.participantIdentity,
          { revokeTokenTs: BigInt(Math.floor(Date.now() / 1000)) }
        );
      }
    } catch (error) {
      console.error(
        'LiveKit participant removal failed after admission revocation',
        error
      );
      throw new ConferenceParticipantRemovalError(
        'Admission was revoked, but LiveKit removal failed; retry the removal.',
        503
      );
    }
  } finally {
    try {
      if (locked) {
        await lockClient.query(
          'SELECT pg_advisory_unlock(hashtextextended($1, 0))',
          [admissionId]
        );
      }
    } finally {
      lockClient.release();
    }
  }
}
