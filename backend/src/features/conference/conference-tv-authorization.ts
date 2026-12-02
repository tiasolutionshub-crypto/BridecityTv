import { db } from '../../shared/database';
import {
  requireApprovedModerator
} from '../programme/programme-authorization';

export class ConferenceTvAuthorizationError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string
  ) {
    super(message);
    this.name = 'ConferenceTvAuthorizationError';
  }
}

export async function requireConferenceTvEligibility(
  moderatorId: string,
  roomId: string
): Promise<{
  roomId: string;
  programmeId: string;
  mediaRoomName: string;
}> {
  await requireApprovedModerator(moderatorId);

  const result = await db.query<{
    room_id: string;
    programme_id: string;
    media_room_name: string;
  }>(
    `SELECT
       cr.id AS room_id,
       p.id AS programme_id,
       cr.media_room_name
     FROM public.conference_rooms cr
     JOIN public.programmes p
       ON p.id = cr.programme_id
     JOIN public.programme_sessions ps
       ON ps.id = cr.programme_session_id
     WHERE cr.id = $1
       AND p.moderator_id = $2
       AND p.status = 'published'
       AND cr.status = 'open'
       AND ps.status = 'live'
       AND NOW() >= ps.starts_at
       AND NOW() < ps.ends_at
     LIMIT 1`,
    [roomId, moderatorId]
  );

  const room = result.rows[0];

  if (!room) {
    throw new ConferenceTvAuthorizationError(
      403,
      'Conference is not eligible for TV broadcasting'
    );
  }

  return {
    roomId: room.room_id,
    programmeId: room.programme_id,
    mediaRoomName: room.media_room_name
  };
}
