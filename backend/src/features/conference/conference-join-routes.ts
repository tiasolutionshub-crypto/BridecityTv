import type { FastifyInstance } from 'fastify';
import { AccessToken, TrackSource } from 'livekit-server-sdk';

import { SESSION_COOKIE_NAME } from '../auth/session-cookie';
import { validateSession } from '../auth/session-service';
import {
  GUEST_IDENTITY_COOKIE_NAME,
  readGuestIdentityCookie
} from './conference-guest-admission-service';

import {
  authorizeConferenceJoin,
  authorizeGuestConferenceJoin,
  ConferenceJoinError,
  type ConferenceJoinAccess
} from './conference-join-service';

type RoomParams = {
  roomId: string;
};

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function registerConferenceJoinRoutes(
  app: FastifyInstance
): void {
  app.post<{ Params: RoomParams }>(
    '/api/v1/conferences/:roomId/join',
    {
      onRequest: app.csrfProtection,
      config: {
        rateLimit: {
          max: 10,
          timeWindow: '15 minutes'
        }
      }
    },
    async (request, reply) => {
      reply.header('Cache-Control', 'no-store');

      let session;

      try {
        session = await validateSession(
          request.cookies[SESSION_COOKIE_NAME]
        );
      } catch (error) {
        request.log.error(
          error,
          'Conference join authentication failed'
        );

        return reply.code(503).send({
          status: 'error',
          message: 'Authentication temporarily unavailable'
        });
      }

      let guestIdentityId: string | undefined;

      try {
        guestIdentityId = readGuestIdentityCookie(
          request.cookies[GUEST_IDENTITY_COOKIE_NAME]
        );
      } catch (error) {
        request.log.error(error, 'Guest identity verification unavailable');

        return reply.code(503).send({
          status: 'error',
          message: 'Guest identity verification temporarily unavailable'
        });
      }

      if (!session && !guestIdentityId) {
        return reply.code(401).send({
          status: 'error',
          message: 'Authentication or guest admission is required'
        });
      }

      if (!UUID_PATTERN.test(request.params.roomId)) {
        return reply.code(400).send({
          status: 'error',
          message: 'Invalid conference room ID'
        });
      }

      let access: ConferenceJoinAccess;
      let identity: string;
      let displayName: string;

      try {
        if (session) {
          access = await authorizeConferenceJoin(
            session.user.id,
            request.params.roomId
          );
          identity = session.user.id;
          displayName = session.user.displayName;
        } else if (guestIdentityId) {
          const guest = await authorizeGuestConferenceJoin(
            guestIdentityId,
            request.params.roomId
          );
          access = guest;
          identity = guest.identity;
          displayName = guest.displayName;
        } else {
          return reply.code(401).send({
            status: 'error',
            message: 'Authentication or guest admission is required'
          });
        }
      } catch (error) {
        if (error instanceof ConferenceJoinError) {
          return reply.code(error.statusCode).send({
            status: 'error',
            message: error.message
          });
        }

        request.log.error(
          error,
          'Conference join authorization failed'
        );

        return reply.code(503).send({
          status: 'error',
          message: 'Conference authorization unavailable'
        });
      }

      const apiKey = process.env.LIVEKIT_API_KEY;
      const apiSecret = process.env.LIVEKIT_API_SECRET;
      const serverUrl = process.env.LIVEKIT_PUBLIC_URL;

      if (!apiKey || !apiSecret || !serverUrl) {
        return reply.code(503).send({
          status: 'error',
          message: 'Conference service not configured'
        });
      }

      try {
        const token = new AccessToken(
          apiKey,
          apiSecret,
          {
            identity,
            name: displayName,
            ttl: '10m'
          }
        );

        const allowedSources: NonNullable<Parameters<typeof token.addGrant>[0]['canPublishSources']> = [];

        if (access.canPublishAudio) {
          allowedSources.push(TrackSource.MICROPHONE);
        }

        if (access.canPublishVideo) {
          allowedSources.push(TrackSource.CAMERA);
        }

        if (access.canShareScreen) {
          allowedSources.push(
            TrackSource.SCREEN_SHARE,
            TrackSource.SCREEN_SHARE_AUDIO
          );
        }

        token.addGrant({
          roomJoin: true,
          room: access.mediaRoomName,
          canPublish: allowedSources.length > 0,
          canPublishSources: allowedSources,
          canSubscribe: true,
          canPublishData: access.canSendData,
          roomAdmin: false,
          roomCreate: false,
          roomList: false,
          roomRecord: false
        });

        const jwt = await token.toJwt();

        return reply.code(200).send({
          status: 'success',
          serverUrl,
          token: jwt,
          role: access.role,
          permissions: {
            microphone: access.canPublishAudio,
            camera: access.canPublishVideo,
            screenShare: access.canShareScreen,
            data: access.canSendData
          }
        });
      } catch (error) {
        request.log.error(
          error,
          'Conference token generation failed'
        );

        return reply.code(503).send({
          status: 'error',
          message: 'Conference access temporarily unavailable'
        });
      }
    }
  );
}
