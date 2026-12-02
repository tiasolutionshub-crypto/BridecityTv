import type { FastifyInstance } from 'fastify';
import { SESSION_COOKIE_NAME } from '../auth/session-cookie';
import { validateSession } from '../auth/session-service';
import {
  setParticipantTvConsent,
  getParticipantTvConsentStatus,
  ParticipantTvConsentError
} from './conference-participant-tv-consent-service';

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function registerConferenceParticipantTvConsentRoutes(
  app: FastifyInstance
): void {
  app.get<{
    Params: { roomId: string };
    Querystring: { broadcastSessionId?: string };
  }>(
    '/api/v1/conferences/:roomId/participant-tv-consent',
    {
      config: {
        rateLimit: {
          max: 30,
          timeWindow: '1 minute'
        }
      }
    },
    async (request, reply) => {
      reply.header('Cache-Control', 'no-store');

      const { roomId } = request.params;
      const { broadcastSessionId } = request.query;

      if (
        !UUID_PATTERN.test(roomId) ||
        typeof broadcastSessionId !== 'string' ||
        !UUID_PATTERN.test(broadcastSessionId)
      ) {
        return reply.code(400).send({
          status: 'error',
          message: 'Invalid participant consent status request'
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
        const consentStatus =
          await getParticipantTvConsentStatus(
            session.user.id,
            roomId,
            broadcastSessionId
          );

        return reply.code(200).send({
          status: 'success',
          roomId,
          broadcastSessionId,
          consentStatus
        });
      } catch (error) {
        if (error instanceof ParticipantTvConsentError) {
          return reply.code(error.statusCode).send({
            status: 'error',
            message: error.message
          });
        }

        request.log.error(
          { err: error },
          'Participant TV consent status retrieval failed'
        );

        return reply.code(503).send({
          status: 'error',
          message: 'Participant TV consent status unavailable'
        });
      }
    }
  );

  app.post<{
    Params: { roomId: string };
    Body: {
      broadcastSessionId: string;
      consent: boolean;
    };
  }>(
    '/api/v1/conferences/:roomId/participant-tv-consent',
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
      const { broadcastSessionId, consent } =
        request.body || {};

      if (
        !UUID_PATTERN.test(roomId) ||
        typeof broadcastSessionId !== 'string' ||
        !UUID_PATTERN.test(broadcastSessionId) ||
        typeof consent !== 'boolean'
      ) {
        return reply.code(400).send({
          status: 'error',
          message: 'Invalid participant TV consent request'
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
        const consentStatus =
          await setParticipantTvConsent(
            session.user.id,
            roomId,
            broadcastSessionId,
            consent
          );

        return reply.code(200).send({
          status: 'success',
          consentStatus
        });
      } catch (error) {
        if (error instanceof ParticipantTvConsentError) {
          return reply.code(error.statusCode).send({
            status: 'error',
            message: error.message
          });
        }

        request.log.error(
          error,
          'Participant TV consent operation failed'
        );

        return reply.code(503).send({
          status: 'error',
          message: 'Participant TV consent unavailable'
        });
      }
    }
  );
}
