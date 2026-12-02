import type { FastifyInstance } from 'fastify';
import { SESSION_COOKIE_NAME } from '../auth/session-cookie';
import { validateSession } from '../auth/session-service';
import {
  grantPersistentTvConsent,
  revokePersistentTvConsent
} from './conference-tv-persistent-consent';
import {
  ConferenceTvAuthorizationError
} from './conference-tv-authorization';
import {
  ProgrammePermissionError
} from '../programme/programme-authorization';

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function registerConferenceTvConsentRoutes(
  app: FastifyInstance
): void {
  app.post<{
    Params: { roomId: string };
    Body: { consent?: boolean };
  }>(
    '/api/v1/conferences/:roomId/tv-consent',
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

      const { roomId } = request.params;
      const consent = request.body?.consent;

      if (
        !UUID_PATTERN.test(roomId) ||
        typeof consent !== 'boolean'
      ) {
        return reply.code(400).send({
          status: 'error',
          message: 'Invalid broadcast consent request'
        });
      }

      let session;

      try {
        session = await validateSession(
          request.cookies[SESSION_COOKIE_NAME]
        );
      } catch {
        return reply.code(503).send({
          status: 'error',
          message: 'Authentication unavailable'
        });
      }

      if (!session) {
        return reply.code(401).send({
          status: 'error',
          message: 'Authentication required'
        });
      }

      try {
        if (consent) {
          await grantPersistentTvConsent(
            session.user.id,
            roomId
          );
        } else {
          const revoked = await revokePersistentTvConsent(
            session.user.id,
            roomId
          );

          if (!revoked) {
            return reply.code(404).send({
              status: 'error',
              message: 'No matching broadcast consent found'
            });
          }
        }

        return reply.code(200).send({
          status: 'success',
          consent
        });
      } catch (error) {
        if (
          error instanceof ConferenceTvAuthorizationError ||
          error instanceof ProgrammePermissionError
        ) {
          return reply.code(403).send({
            status: 'error',
            message: 'Conference TV permission denied'
          });
        }

        request.log.error(
          error,
          'Conference TV consent operation failed'
        );

        return reply.code(503).send({
          status: 'error',
          message: 'TV consent temporarily unavailable'
        });
      }
    }
  );
}
