import { db } from '../../shared/database';
import {
  requireApprovedModerator,
  ProgrammePermissionError
} from '../programme/programme-authorization';

export class ConferenceJoinError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string
  ) {
    super(message);
    this.name = 'ConferenceJoinError';
  }
}

export type ConferenceJoinAccess = {
  mediaRoomName: string;
  role: 'moderator' | 'participant';
  canPublishAudio: boolean;
  canPublishVideo: boolean;
  canShareScreen: boolean;
  canSendData: boolean;
};

export type GuestConferenceJoinAccess = ConferenceJoinAccess & {
  identity: string;
  displayName: string;
};

export function isConferenceJoinable(
  state: {
    programmeStatus: string;
    roomStatus: string;
    sessionStatus: string;
    startsAt: Date | string;
    endsAt: Date | string;
  },
  now: number = Date.now()
): boolean {
  const startsAt = new Date(state.startsAt).getTime();
  const endsAt = new Date(state.endsAt).getTime();

  return state.programmeStatus === 'published' &&
    state.roomStatus === 'open' &&
    state.sessionStatus === 'live' &&
    Number.isFinite(startsAt) &&
    Number.isFinite(endsAt) &&
    startsAt <= now &&
    endsAt > now;
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function authorizeConferenceJoin(
  userId: string,
  roomId: string
): Promise<ConferenceJoinAccess> {
  const result = await db.query<{
    media_room_name: string;
    programme_status: string;
    room_status: string;
    session_status: string;
    starts_at: Date;
    ends_at: Date;
    moderator_id: string;
    visibility: string;
    access_policy: string;
    admission_policy: string;
    admission_status: string | null;
    can_publish_audio: boolean | null;
    can_publish_video: boolean | null;
    can_share_screen: boolean | null;
    can_send_data: boolean | null;
    invitation_accepted: boolean;
  }>(
    `SELECT
       cr.media_room_name,
       p.status AS programme_status,
       cr.status AS room_status,
       ps.status AS session_status,
       ps.starts_at,
       ps.ends_at,
       p.moderator_id,
       p.visibility,
       p.access_policy,
       p.admission_policy,
       ca.status AS admission_status,
       cmp.can_publish_audio,
       cmp.can_publish_video,
       cmp.can_share_screen,
       cmp.can_send_data,
       EXISTS (
         SELECT 1
         FROM public.invitations i
         WHERE i.programme_id = p.id
           AND i.intended_user_id = $2
           AND i.status = 'accepted'
           AND i.accepted_at IS NOT NULL
       ) AS invitation_accepted
     FROM public.conference_rooms cr
     JOIN public.programmes p
       ON p.id = cr.programme_id
     JOIN public.programme_sessions ps
       ON ps.id = cr.programme_session_id
     LEFT JOIN public.conference_admissions ca
       ON ca.room_id = cr.id
      AND ca.user_id = $2
      AND ca.status = 'admitted'
     LEFT JOIN public.conference_media_permissions cmp
       ON cmp.admission_id = ca.id
     WHERE cr.id = $1
       AND p.status = 'published'
     LIMIT 1`,
    [roomId, userId]
  );

  const room = result.rows[0];

  if (!room) {
    throw new ConferenceJoinError(
      404,
      'Conference unavailable'
    );
  }

  if (
    !isConferenceJoinable({
      programmeStatus: room.programme_status,
      roomStatus: room.room_status,
      sessionStatus: room.session_status,
      startsAt: room.starts_at,
      endsAt: room.ends_at
    })
  ) {
    throw new ConferenceJoinError(
      409,
      'Conference is not currently live'
    );
  }

  if (room.moderator_id === userId) {
    try {
      await requireApprovedModerator(userId);
    } catch (error) {
      if (error instanceof ProgrammePermissionError) {
        throw new ConferenceJoinError(
          403,
          'Moderator authorization required'
        );
      }
      throw error;
    }

    return {
      mediaRoomName: room.media_room_name,
      role: 'moderator',
      canPublishAudio: true,
      canPublishVideo: true,
      canShareScreen: true,
      canSendData: true
    };
  }

  if (
    room.visibility === 'private' &&
    room.access_policy === 'invite_only' &&
    !room.invitation_accepted
  ) {
    throw new ConferenceJoinError(
      403,
      'Accepted invitation required'
    );
  }

  if (room.admission_status !== 'admitted') {
    throw new ConferenceJoinError(
      403,
      'Moderator admission required'
    );
  }

  return {
    mediaRoomName: room.media_room_name,
    role: 'participant',
    canPublishAudio: room.can_publish_audio === true,
    canPublishVideo: room.can_publish_video === true,
    canShareScreen: room.can_share_screen === true,
    canSendData: room.can_send_data === true
  };
}

export async function authorizeGuestConferenceJoin(
  guestIdentityId: string,
  roomId: string
): Promise<GuestConferenceJoinAccess> {
  if (!UUID_PATTERN.test(guestIdentityId)) {
    throw new ConferenceJoinError(
      403,
      'Valid guest admission is required'
    );
  }

  const result = await db.query<{
    media_room_name: string;
    programme_status: string;
    room_status: string;
    session_status: string;
    starts_at: Date;
    ends_at: Date;
    display_name: string;
    admission_id: string | null;
    admission_status: string | null;
    can_publish_audio: boolean | null;
    can_publish_video: boolean | null;
    can_share_screen: boolean | null;
    can_send_data: boolean | null;
  }>(
    `SELECT
       cr.media_room_name,
      p.status AS programme_status,
       cr.status AS room_status,
       ps.status AS session_status,
       ps.starts_at,
       ps.ends_at,
       gi.display_name,
       ca.id AS admission_id,
       ca.status AS admission_status,
       cmp.can_publish_audio,
       cmp.can_publish_video,
       cmp.can_share_screen,
       cmp.can_send_data
     FROM public.conference_rooms AS cr
     JOIN public.programmes AS p
       ON p.id = cr.programme_id
     JOIN public.programme_sessions AS ps
       ON ps.id = cr.programme_session_id
     JOIN public.guest_identities AS gi
       ON gi.id = $2
      AND gi.expires_at > NOW()
     LEFT JOIN public.conference_admissions AS ca
       ON ca.room_id = cr.id
      AND ca.guest_identity_id = gi.id
      AND ca.status IN ('waiting', 'admitted')
     LEFT JOIN public.conference_media_permissions AS cmp
       ON cmp.admission_id = ca.id
     WHERE cr.id = $1
       AND p.status = 'published'
       AND p.visibility = 'public'
       AND p.access_policy = 'open_guest'
     LIMIT 1`,
    [roomId, guestIdentityId]
  );
  const guest = result.rows[0];

  if (!guest) {
    throw new ConferenceJoinError(
      403,
      'Guest access is unavailable for this conference'
    );
  }
  if (
    !isConferenceJoinable({
      programmeStatus: guest.programme_status,
      roomStatus: guest.room_status,
      sessionStatus: guest.session_status,
      startsAt: guest.starts_at,
      endsAt: guest.ends_at
    })
  ) {
    throw new ConferenceJoinError(
      409,
      'Conference is not currently live'
    );
  }
  if (
    !guest.admission_id ||
    guest.admission_status !== 'admitted'
  ) {
    throw new ConferenceJoinError(
      403,
      'Moderator admission required'
    );
  }

  return {
    mediaRoomName: guest.media_room_name,
    role: 'participant',
    identity: `guest-${guest.admission_id}`,
    displayName: guest.display_name,
    canPublishAudio: guest.can_publish_audio === true,
    canPublishVideo: guest.can_publish_video === true,
    canShareScreen: guest.can_share_screen === true,
    canSendData: guest.can_send_data === true
  };
}
