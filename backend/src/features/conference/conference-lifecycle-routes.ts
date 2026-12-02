import type { FastifyInstance } from 'fastify';

import { SESSION_COOKIE_NAME } from '../auth/session-cookie';
import { validateSession } from '../auth/session-service';

import {
  ProgrammePermissionError
} from '../programme/programme-authorization';

import {
  openConference,
  endConference,
  ConferenceLifecycleError
} from './conference-lifecycle-service';

type RoomParams = {
  roomId: string;
};

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function registerConferenceLifecycleRoutes(
  app: FastifyInstance
): void {
  app.post<{ Params: RoomParams }>(
    '/api/v1/conferences/:roomId/open',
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

      let session;

      try {
        session = await validateSession(
          request.cookies[SESSION_COOKIE_NAME]
        );
      } catch (error) {
        request.log.error(
          error,
          'Conference opening authentication failed'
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

      if (!UUID_PATTERN.test(request.params.roomId)) {
        return reply.code(400).send({
          status: 'error',
          message: 'Invalid conference room ID'
        });
      }

      try {
        const room = await openConference(
          session.user.id,
          request.params.roomId
        );

        return reply.code(200).send({
          status: 'success',
          room
        });
      } catch (error) {
        if (error instanceof ProgrammePermissionError) {
          return reply.code(403).send({
            status: 'error',
            message: 'Approved moderator permission required'
          });
        }

        if (error instanceof ConferenceLifecycleError) {
          return reply.code(error.statusCode).send({
            status: 'error',
            message: error.message
          });
        }

        request.log.error(
          error,
          'Conference opening failed'
        );

        return reply.code(503).send({
          status: 'error',
          message: 'Conference opening temporarily unavailable'
        });
      }
    }
  );

  app.post<{ Params: RoomParams }>(
    '/api/v1/conferences/:roomId/end',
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

      let session;
      try {
        session = await validateSession(
          request.cookies[SESSION_COOKIE_NAME]
        );
      } catch (error) {
        request.log.error(error, 'Conference ending authentication failed');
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

      if (!UUID_PATTERN.test(request.params.roomId)) {
        return reply.code(400).send({
          status: 'error',
          message: 'Invalid conference room ID'
        });
      }

      try {
        const room = await endConference(
          session.user.id,
          request.params.roomId
        );
        return reply.send({ status: 'success', room });
      } catch (error) {
        if (error instanceof ProgrammePermissionError) {
          return reply.code(403).send({
            status: 'error',
            message: 'Approved moderator permission required'
          });
        }
        if (error instanceof ConferenceLifecycleError) {
          return reply.code(error.statusCode).send({
            status: 'error',
            message: error.message
          });
        }
        request.log.error(error, 'Conference ending failed');
        return reply.code(503).send({
          status: 'error',
          message: 'Conference ending temporarily unavailable'
        });
      }
    }
  );
}
