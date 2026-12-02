import type { FastifyInstance } from 'fastify';

import {
  SESSION_COOKIE_NAME
} from '../auth/session-cookie';

import {
  validateSession
} from '../auth/session-service';

import {
  editProgrammeDraft,
  ProgrammeNotFoundError,
  ProgrammeNotEditableError
} from './programme-editing';

import {
  InvalidProgrammeInputError
} from './programme-validation';

import {
  ProgrammePermissionError
} from './programme-authorization';

interface ProgrammeEditParams {
  programmeId: string;
}

export function registerProgrammeEditingRoute(
  app: FastifyInstance
): void {
  app.patch<{ Params: ProgrammeEditParams }>(
    '/api/v1/programmes/:programmeId',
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
          'Programme editing session validation failed'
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
        const programme = await editProgrammeDraft(
          session.user.id,
          request.params.programmeId,
          request.body
        );

        return reply.code(200).send({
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

        if (error instanceof ProgrammeNotFoundError) {
          return reply.code(404).send({
            status: 'error',
            message: 'Programme not found'
          });
        }

        if (error instanceof ProgrammePermissionError) {
          return reply.code(403).send({
            status: 'error',
            message: 'Programme editing permission denied'
          });
        }

        if (error instanceof ProgrammeNotEditableError) {
          return reply.code(409).send({
            status: 'error',
            message: 'Only draft programmes can be edited'
          });
        }

        request.log.error(
          error,
          'Programme editing failed'
        );

        return reply.code(503).send({
          status: 'error',
          message: 'Programme editing temporarily unavailable'
        });
      }
    }
  );
}
