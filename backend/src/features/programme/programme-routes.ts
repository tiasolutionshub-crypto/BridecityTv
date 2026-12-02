import type { FastifyInstance } from 'fastify';

import {
  SESSION_COOKIE_NAME
} from '../auth/session-cookie';

import {
  validateSession
} from '../auth/session-service';

import {
  createProgrammeDraft
} from './programme-creation';

import {
  InvalidProgrammeInputError
} from './programme-validation';

import {
  ProgrammePermissionError
} from './programme-authorization';

export function registerProgrammeCreationRoute(
  app: FastifyInstance
): void {
  app.post(
    '/api/v1/programmes',
    {
      onRequest: app.csrfProtection,
      config: {
        rateLimit: {
          max: 5,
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
          'Programme creation session validation failed'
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
        const programme = await createProgrammeDraft(
          session.user.id,
          request.body
        );

        return reply.code(201).send({
          status: 'success',
          programme
        });
      } catch (error) {
        if (error instanceof InvalidProgrammeInputError) {
          return reply.code(400).send({
            status: 'error',
            message: error.message
          });
        }

        if (error instanceof ProgrammePermissionError) {
          return reply.code(403).send({
            status: 'error',
            message: 'Approved moderator permission required'
          });
        }

        request.log.error(
          error,
          'Programme creation failed'
        );

        return reply.code(503).send({
          status: 'error',
          message: 'Programme creation temporarily unavailable'
        });
      }
    }
  );
}
