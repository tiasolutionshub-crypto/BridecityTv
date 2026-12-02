import { db } from '../../shared/database';
import { RoomServiceClient } from 'livekit-server-sdk';
import {
  requireApprovedModerator,
  ProgrammePermissionError
} from '../programme/programme-authorization';

export class ConferenceLifecycleError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string
  ) {
    super(message);
    this.name = 'ConferenceLifecycleError';
  }
}

export async function openConference(
  moderatorId: string,
  roomId: string
) {
  await requireApprovedModerator(moderatorId);

  const client = await db.connect();

  try {
    await client.query('BEGIN');

    const result = await client.query<{
      room_id: string;
      room_status: string;
      session_id: string;
      session_status: string;
      starts_at: Date;
      ends_at: Date;
    }>(
      `SELECT
         cr.id AS room_id,
         cr.status AS room_status,
         ps.id AS session_id,
         ps.status AS session_status,
         ps.starts_at,
         ps.ends_at
       FROM public.conference_rooms cr
       JOIN public.programmes p
         ON p.id = cr.programme_id
       JOIN public.programme_sessions ps
         ON ps.id = cr.programme_session_id
       WHERE cr.id = $1
         AND p.moderator_id = $2
         AND p.status = 'published'
       FOR UPDATE OF cr, ps`,
      [roomId, moderatorId]
    );

    const room = result.rows[0];

    if (!room) {
      throw new ConferenceLifecycleError(
        404,
        'Conference not found or moderator permission denied'
      );
    }

    if (
      room.room_status !== 'closed' ||
      room.session_status !== 'scheduled'
    ) {
      throw new ConferenceLifecycleError(
        409,
        'Conference cannot be opened in its current state'
      );
    }

    const now = Date.now();
    const startsAt = new Date(room.starts_at).getTime();
    const endsAt = new Date(room.ends_at).getTime();

    if (now < startsAt || now >= endsAt) {
      throw new ConferenceLifecycleError(
        409,
        'Conference can only open during its scheduled time'
      );
    }

    await client.query(
      `UPDATE public.programme_sessions
       SET status = 'live',
           updated_at = NOW()
       WHERE id = $1`,
      [room.session_id]
    );

    const updated = await client.query(
      `UPDATE public.conference_rooms
       SET status = 'open',
           opened_at = NOW()
       WHERE id = $1
       RETURNING
         id,
         media_room_name AS "mediaRoomName",
         status,
         opened_at AS "openedAt"`,
      [roomId]
    );

    await client.query('COMMIT');

    return updated.rows[0];
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function endConference(
  moderatorId: string,
  roomId: string
): Promise<{
  roomId: string;
  roomStatus: 'ended';
  sessionId: string;
  sessionStatus: 'ended';
}> {
  const client = await db.connect();
  let transactionOpen = false;
  let mediaRoomName: string | undefined;
  let sessionId: string | undefined;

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

    const result = await client.query<{
      room_id: string;
      programme_id: string;
      moderator_id: string;
      media_room_name: string;
      room_status: string;
      session_id: string;
      session_status: string;
    }>(
      `SELECT
         cr.id AS room_id,
         p.id AS programme_id,
         p.moderator_id,
         cr.media_room_name,
         cr.status AS room_status,
         ps.id AS session_id,
         ps.status AS session_status
       FROM public.conference_rooms AS cr
       JOIN public.programmes AS p
         ON p.id = cr.programme_id
       JOIN public.programme_sessions AS ps
         ON ps.id = cr.programme_session_id
        AND ps.programme_id = p.id
       WHERE cr.id = $1
       FOR UPDATE OF p, cr, ps`,
      [roomId]
    );
    const room = result.rows[0];

    if (!room || room.moderator_id !== moderatorId) {
      throw new ConferenceLifecycleError(
        404,
        'Conference not found or moderator permission denied'
      );
    }

    mediaRoomName = room.media_room_name;
    sessionId = room.session_id;

    if (
      room.room_status === 'ended' &&
      room.session_status === 'ended'
    ) {
      // Permit retries of media-server cleanup after the lifecycle commit.
    } else {
      if (
        room.room_status !== 'open' ||
        !['live', 'interrupted'].includes(room.session_status)
      ) {
        throw new ConferenceLifecycleError(
          409,
          'Only an open, active conference can be ended'
        );
      }

      const sessionUpdate = await client.query(
        `UPDATE public.programme_sessions
         SET status = 'ended',
             updated_at = NOW()
         WHERE id = $1
           AND status IN ('live', 'interrupted')
         RETURNING id`,
        [room.session_id]
      );
      const roomUpdate = await client.query(
        `UPDATE public.conference_rooms
         SET status = 'ended',
             ended_at = NOW()
         WHERE id = $1
           AND status = 'open'
         RETURNING id`,
        [room.room_id]
      );

      if (sessionUpdate.rowCount !== 1 || roomUpdate.rowCount !== 1) {
        throw new ConferenceLifecycleError(
          409,
          'Conference state changed before it could be ended'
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
           'conference_session_ended',
           $4::jsonb,
           $5::jsonb
         )
         RETURNING id`,
        [
          room.programme_id,
          room.session_id,
          moderatorId,
          JSON.stringify({
            roomId: room.room_id,
            roomStatus: room.room_status,
            sessionId: room.session_id,
            sessionStatus: room.session_status
          }),
          JSON.stringify({
            roomId: room.room_id,
            roomStatus: 'ended',
            sessionId: room.session_id,
            sessionStatus: 'ended'
          })
        ]
      );
      if (audit.rowCount !== 1) {
        throw new Error('Conference lifecycle audit creation failed');
      }
    }

    await client.query('COMMIT');
    transactionOpen = false;
  } catch (error) {
    if (transactionOpen) {
      try {
        await client.query('ROLLBACK');
      } catch (rollbackError) {
        throw new AggregateError(
          [error, rollbackError],
          'Conference ending and rollback both failed'
        );
      }
    }
    throw error;
  } finally {
    client.release();
  }

  if (!mediaRoomName || !sessionId) {
    throw new Error('Ended conference media room was not resolved');
  }

  const apiKey = process.env.LIVEKIT_API_KEY;
  const apiSecret = process.env.LIVEKIT_API_SECRET;
  const serverUrl = process.env.LIVEKIT_PUBLIC_URL;

  if (!apiKey || !apiSecret || !serverUrl) {
    throw new ConferenceLifecycleError(
      503,
      'Conference ended, but LiveKit configuration is unavailable for disconnecting participants.'
    );
  }

  try {
    const livekit = new RoomServiceClient(serverUrl, apiKey, apiSecret);
    const rooms = await livekit.listRooms([mediaRoomName]);

    if (rooms.some(room => room.name === mediaRoomName)) {
      const participants = await livekit.listParticipants(mediaRoomName);
      const revokeTokenTs = BigInt(Math.floor(Date.now() / 1000));

      await Promise.all(
        participants.map(participant =>
          livekit.removeParticipant(
            mediaRoomName,
            participant.identity,
            { revokeTokenTs }
          )
        )
      );
      await livekit.deleteRoom(mediaRoomName);
    }
  } catch (error) {
    console.error(
      'Conference lifecycle ended, but LiveKit disconnection failed',
      error
    );
    throw new ConferenceLifecycleError(
      503,
      'Conference ended, but connected participants could not all be disconnected. Retry ending the conference.'
    );
  }

  return {
    roomId,
    roomStatus: 'ended',
    sessionId,
    sessionStatus: 'ended'
  };
}
