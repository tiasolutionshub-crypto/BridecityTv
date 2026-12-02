import type { FastifyInstance } from 'fastify';

import {
  SESSION_COOKIE_NAME
} from '../auth/session-cookie';

import {
  validateSession
} from '../auth/session-service';

import {
  requireApprovedModerator,
  ProgrammePermissionError
} from '../programme/programme-authorization';

export function registerConferencePermissionRoute(
  app: FastifyInstance
): void {
  app.get(
    '/api/v1/conferences/moderator-permission',
    {
      config: {
        rateLimit: {
          max: 30,
          timeWindow: '15 minutes'
        }
      }
    },
    async (request, reply) => {
      reply.header('Cache-Control', 'no-store');

      const token =
        request.cookies[SESSION_COOKIE_NAME];

      let session;

      try {
        session = await validateSession(token);
      } catch {
        request.log.error(
          'Conference permission session validation failed'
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

        return reply.code(200).send({
          status: 'success',
          canModerate: true
        });
      } catch (error) {
        if (error instanceof ProgrammePermissionError) {
          return reply.code(403).send({
            status: 'error',
            message: 'Approved moderator permission required'
          });
        }

        request.log.error(
          error,
          'Conference moderator permission check failed'
        );

        return reply.code(503).send({
          status: 'error',
          message: 'Conference permission temporarily unavailable'
        });
      }
    }
  );
}
