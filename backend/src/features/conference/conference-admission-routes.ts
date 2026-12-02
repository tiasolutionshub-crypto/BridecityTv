import type { FastifyInstance } from 'fastify';
import { SESSION_COOKIE_NAME } from '../auth/session-cookie';
import { validateSession } from '../auth/session-service';
import {
  requestConferenceAdmission,
  ConferenceAdmissionError
} from './conference-admission-service';

export function registerConferenceAdmissionRoutes(
  app: FastifyInstance
): void {
  app.post<{ Params: { roomId: string } }>(
    '/api/v1/conferences/:roomId/admission-request',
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
      } catch {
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

      const { roomId } = request.params;

      if (
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(roomId)
      ) {
        return reply.code(400).send({
          status: 'error',
          message: 'Invalid conference room'
        });
      }

      try {
        const admission = await requestConferenceAdmission(
          session.user.id,
          roomId,
          session.user.displayName
        );

        return reply.code(200).send({
          status: 'success',
          admission
        });
      } catch (error) {
        if (error instanceof ConferenceAdmissionError) {
          return reply.code(error.statusCode).send({
            status: 'error',
            message: error.message
          });
        }

        request.log.error(
          error,
          'Conference admission request failed'
        );

        return reply.code(503).send({
          status: 'error',
          message: 'Conference admission temporarily unavailable'
        });
      }
    }
  );
}
