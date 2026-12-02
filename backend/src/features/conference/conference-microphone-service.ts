import { RoomServiceClient, TrackSource } from 'livekit-server-sdk';

import { db } from '../../shared/database';
import { requireApprovedModerator } from '../programme/programme-authorization';

export class MicrophoneModerationError extends Error {
  constructor(
    message: string,
    public readonly statusCode: number = 403
  ) {
    super(message);
    this.name = 'MicrophoneModerationError';
  }
}

export type MicrophonePermissionTarget = {
  admissionId: string;
  roomId: string;
  mediaRoomName: string;
  participantIdentity: string;
  canPublishAudio: boolean;
  canPublishVideo: boolean;
  canShareScreen: boolean;
  canSendData: boolean;
};

export type ParticipantMediaPermission =
  | 'microphone'
  | 'camera'
  | 'screenShare';

const mediaPermissionConfiguration = {
  microphone: {
    column: 'can_publish_audio',
    eventPrefix: 'microphone',
    targetProperty: 'canPublishAudio'
  },
  camera: {
    column: 'can_publish_video',
    eventPrefix: 'camera',
    targetProperty: 'canPublishVideo'
  },
  screenShare: {
    column: 'can_share_screen',
    eventPrefix: 'screen_sharing',
    targetProperty: 'canShareScreen'
  }
} as const;

export async function findMicrophonePermissionTarget(
  moderatorId: string,
  roomId: string,
  admissionId: string
): Promise<MicrophonePermissionTarget | null> {
  await requireApprovedModerator(moderatorId);

  const result = await db.query<MicrophonePermissionTarget>(
    `SELECT
       ca.id AS "admissionId",
       ca.room_id AS "roomId",
       cr.media_room_name AS "mediaRoomName",
       COALESCE(
         ca.user_id::text,
         'guest-' || ca.id::text
       ) AS "participantIdentity",
       cmp.can_publish_audio AS "canPublishAudio",
       cmp.can_publish_video AS "canPublishVideo",
       cmp.can_share_screen AS "canShareScreen",
       cmp.can_send_data AS "canSendData"
     FROM public.conference_admissions ca
     JOIN public.conference_rooms cr
       ON cr.id = ca.room_id
     JOIN public.programmes p
       ON p.id = cr.programme_id
     JOIN public.conference_media_permissions cmp
       ON cmp.admission_id = ca.id
     WHERE ca.id = $3
       AND ca.room_id = $2
       AND p.moderator_id = $1
       AND cr.status = 'open'
       AND ca.status = 'admitted'
       AND (
         ca.user_id IS NOT NULL
         OR ca.guest_identity_id IS NOT NULL
       )
       AND ca.role <> 'moderator'`,
    [moderatorId, roomId, admissionId]
  );

  return result.rows[0] ?? null;
}

export function buildMicrophonePermission(
  target: MicrophonePermissionTarget,
  microphoneEnabled: boolean
) {
  return buildParticipantMediaPermission(
    target,
    'microphone',
    microphoneEnabled
  );
}

export function buildParticipantMediaPermission(
  target: MicrophonePermissionTarget,
  media: ParticipantMediaPermission,
  enabled: boolean
) {
  const updatedTarget = {
    ...target,
    [mediaPermissionConfiguration[media].targetProperty]: enabled
  };
  const sources: Array<(typeof TrackSource)[keyof typeof TrackSource]> = [];

  if (updatedTarget.canPublishVideo) {
    sources.push(TrackSource.CAMERA);
  }

  if (updatedTarget.canPublishAudio) {
    sources.push(TrackSource.MICROPHONE);
  }

  if (updatedTarget.canShareScreen) {
    sources.push(
      TrackSource.SCREEN_SHARE,
      TrackSource.SCREEN_SHARE_AUDIO
    );
  }

  return {
    canSubscribe: true,
    canPublish: sources.length > 0,
    canPublishData: updatedTarget.canSendData,
    canPublishSources: sources
  };
}

export async function enforceLiveMicrophonePermission(
  target: MicrophonePermissionTarget,
  microphoneEnabled: boolean
): Promise<void> {
  await enforceLiveParticipantMediaPermission(
    target,
    'microphone',
    microphoneEnabled
  );
}

export async function enforceLiveParticipantMediaPermission(
  target: MicrophonePermissionTarget,
  media: ParticipantMediaPermission,
  enabled: boolean
): Promise<boolean> {
  const apiKey = process.env.LIVEKIT_API_KEY;
  const apiSecret = process.env.LIVEKIT_API_SECRET;
  const serverUrl = process.env.LIVEKIT_PUBLIC_URL;

  if (!apiKey || !apiSecret || !serverUrl) {
    throw new MicrophoneModerationError(
      'LiveKit configuration unavailable',
      503
    );
  }

  const livekit = new RoomServiceClient(
    serverUrl,
    apiKey,
    apiSecret
  );

  const participants = await livekit.listParticipants(
    target.mediaRoomName
  );

  const connected = participants.find(
    participant =>
      participant.identity === target.participantIdentity
  );

  if (!connected) return false;

  const existing = connected.permission;

  if (!existing) {
    throw new MicrophoneModerationError(
      'Participant LiveKit permissions unavailable',
      503
    );
  }

  const desired = buildParticipantMediaPermission(
    target,
    media,
    enabled
  );

  await livekit.updateParticipant(
    target.mediaRoomName,
    target.participantIdentity,
    {
      permission: {
        ...existing,
        canPublish: desired.canPublish,
        canPublishData: desired.canPublishData,
        canPublishSources: desired.canPublishSources
      }
    }
  );

  return true;
}

export async function applyParticipantMediaPermissionChange(
  target: MicrophonePermissionTarget,
  media: ParticipantMediaPermission,
  enabled: boolean,
  wasEnabled: boolean,
  operations: {
    synchronize: (
      target: MicrophonePermissionTarget,
      media: ParticipantMediaPermission,
      enabled: boolean
    ) => Promise<boolean>;
    persist: () => Promise<void>;
    revokeToken: () => Promise<void>;
  }
): Promise<void> {
  const participantConnected = await operations.synchronize(
    target,
    media,
    enabled
  );

  if (wasEnabled !== enabled) {
    try {
      await operations.persist();
    } catch (error) {
      try {
        await operations.synchronize(target, media, wasEnabled);
      } catch (restoreError) {
        console.error(
          'LiveKit participant media permission restoration failed',
          restoreError
        );
      }

      throw error;
    }
  }

  if (!enabled && participantConnected) {
    await operations.revokeToken();
  }
}

export async function persistMicrophonePermission(
  moderatorId: string,
  target: MicrophonePermissionTarget,
  microphoneEnabled: boolean
): Promise<void> {
  await persistParticipantMediaPermission(
    moderatorId,
    target,
    'microphone',
    microphoneEnabled
  );
}

export async function persistParticipantMediaPermission(
  moderatorId: string,
  target: MicrophonePermissionTarget,
  media: ParticipantMediaPermission,
  enabled: boolean
): Promise<void> {
  const configuration = mediaPermissionConfiguration[media];
  const client = await db.connect();

  try {
    await client.query('BEGIN');

    const updated = await client.query(
      `UPDATE public.conference_media_permissions cmp
       SET ${configuration.column} = $4,
           updated_by = $1,
           updated_at = NOW()
       FROM public.conference_admissions ca
       JOIN public.conference_rooms cr
         ON cr.id = ca.room_id
       JOIN public.programmes p
         ON p.id = cr.programme_id
       WHERE cmp.admission_id = ca.id
         AND ca.id = $3
         AND ca.room_id = $2
         AND p.moderator_id = $1
         AND cr.status = 'open'
         AND ca.status = 'admitted'
         AND ca.role <> 'moderator'
         AND (
           ca.user_id IS NOT NULL
           OR ca.guest_identity_id IS NOT NULL
         )
       RETURNING cmp.admission_id`,
      [
        moderatorId,
        target.roomId,
        target.admissionId,
        enabled
      ]
    );

    if (updated.rowCount !== 1) {
      throw new Error('Participant media permission update denied');
    }

    await client.query(
      `INSERT INTO public.conference_moderation_events
         (room_id, target_admission_id, actor_id, action)
       VALUES ($1, $2, $3, $4)`,
      [
        target.roomId,
        target.admissionId,
        moderatorId,
        `${configuration.eventPrefix}_${enabled ? 'enabled' : 'disabled'}`
      ]
    );

    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function changeParticipantMicrophone(
  moderatorId: string,
  roomId: string,
  admissionId: string,
  microphoneEnabled: boolean
): Promise<void> {
  await changeParticipantMediaPermission(
    moderatorId,
    roomId,
    admissionId,
    'microphone',
    microphoneEnabled
  );
}

export async function changeParticipantMediaPermission(
  moderatorId: string,
  roomId: string,
  admissionId: string,
  media: ParticipantMediaPermission,
  enabled: boolean
): Promise<void> {
  const lockClient = await db.connect();
  let locked = false;

  try {
    await lockClient.query(
      'SELECT pg_advisory_lock(hashtextextended($1, 0))',
      [admissionId]
    );
    locked = true;

    const target = await findMicrophonePermissionTarget(
      moderatorId,
      roomId,
      admissionId
    );

    if (!target) {
      throw new MicrophoneModerationError('Eligible conference participant not found');
    }

    const wasEnabled =
      target[mediaPermissionConfiguration[media].targetProperty];

    await applyParticipantMediaPermissionChange(
      target,
      media,
      enabled,
      wasEnabled,
      {
        synchronize: enforceLiveParticipantMediaPermission,
        persist: () =>
          persistParticipantMediaPermission(
            moderatorId,
            target,
            media,
            enabled
          ),
        revokeToken: async () => {
          const apiKey = process.env.LIVEKIT_API_KEY;
          const apiSecret = process.env.LIVEKIT_API_SECRET;
          const serverUrl = process.env.LIVEKIT_PUBLIC_URL;

          if (!apiKey || !apiSecret || !serverUrl) {
            throw new MicrophoneModerationError(
              'LiveKit configuration unavailable for participant token revocation',
              503
            );
          }

          try {
            const livekit = new RoomServiceClient(
              serverUrl,
              apiKey,
              apiSecret
            );
            await livekit.removeParticipant(
              target.mediaRoomName,
              target.participantIdentity,
              { revokeTokenTs: BigInt(Math.floor(Date.now() / 1000)) }
            );
          } catch (error) {
            console.error(
              'LiveKit participant removal after media permission revocation failed',
              error
            );
            throw new MicrophoneModerationError(
              'Media permission was saved, but the connected participant could not be disconnected and their token revoked; retry the restriction.',
              503
            );
          }
        }
      }
    );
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
