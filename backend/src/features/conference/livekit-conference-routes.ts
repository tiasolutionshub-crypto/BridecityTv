import type { FastifyInstance } from 'fastify';
import { AccessToken } from 'livekit-server-sdk';

import { SESSION_COOKIE_NAME } from '../auth/session-cookie';
import { validateSession } from '../auth/session-service';
import {
  requireApprovedModerator,
  ProgrammePermissionError
} from '../programme/programme-authorization';

const TEST_ROOM = 'bcc-v2-development-test';

export function registerLiveKitConferenceRoutes(
  app: FastifyInstance
): void {
  app.post(
    '/api/v1/conferences/join',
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

      const body = request.body as
        | { room?: unknown }
        | null;

      if (
        !body ||
        body.room !== TEST_ROOM
      ) {
        return reply.code(400).send({
          status: 'error',
          message: 'Invalid development conference'
        });
      }

      let session;

      try {
        session = await validateSession(
          request.cookies[SESSION_COOKIE_NAME]
        );
      } catch {
        request.log.error(
          'LiveKit session validation failed'
        );

        return reply.code(503).send({
          status: 'error',
          message: 'Authentication temporarily unavailable'
        });
      }

      if (!session) {
        return reply.code(401).send({
          status: 'error',
          message: 'Authentication required'
        });
      }

      try {
        await requireApprovedModerator(session.user.id);
      } catch (error) {
        if (error instanceof ProgrammePermissionError) {
          return reply.code(403).send({
            status: 'error',
            message: 'Approved moderator permission required'
          });
        }

        request.log.error(
          error,
          'LiveKit moderator authorization failed'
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
            identity: session.user.id,
            name: session.user.displayName,
            ttl: '10m'
          }
        );

        token.addGrant({
          roomJoin: true,
          room: TEST_ROOM,
          canPublish: true,
          canSubscribe: true,
          canPublishData: true,
          roomAdmin: false,
          roomCreate: false,
          roomList: false,
          roomRecord: false
        });

        const jwt = await token.toJwt();

        return reply.code(200).send({
          status: 'success',
          serverUrl,
          token: jwt
        });
      } catch (error) {
        request.log.error(
          error,
          'LiveKit token generation failed'
        );

        return reply.code(503).send({
          status: 'error',
          message: 'Conference access temporarily unavailable'
        });
      }
    }
  );
}
