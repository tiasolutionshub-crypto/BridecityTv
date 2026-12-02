import type { FastifyInstance } from 'fastify';

import { SESSION_COOKIE_NAME } from '../auth/session-cookie';
import { validateSession } from '../auth/session-service';

import {
  verifyParticipantTvSelection,
  ParticipantTvSelectionError
} from './conference-participant-tv-selection-service';

import {
  TvDirectorPermissionError
} from './tv-director-authorization';

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function registerConferenceParticipantTvSelectionRoutes(
  app: FastifyInstance
): void {
  app.post<{
    Params: { roomId: string };
    Body: {
      broadcastSessionId: string;
      participantId: string;
    };
  }>(
    '/api/v1/conferences/:roomId/participant-tv-selection',
    {
      onRequest: app.csrfProtection,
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
      const { broadcastSessionId, participantId } =
        request.body || {};

      if (
        !UUID_PATTERN.test(roomId) ||
        typeof broadcastSessionId !== 'string' ||
        !UUID_PATTERN.test(broadcastSessionId) ||
        typeof participantId !== 'string' ||
        !UUID_PATTERN.test(participantId)
      ) {
        return reply.code(400).send({
          status: 'error',
          message: 'Invalid participant television selection request'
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
        await verifyParticipantTvSelection(
          session.user.id,
          roomId,
          broadcastSessionId,
          participantId
        );

        return reply.code(200).send({
          status: 'success',
          authorized: true,
          roomId,
          broadcastSessionId,
          participantId
        });
      } catch (error) {
        if (
          error instanceof ParticipantTvSelectionError ||
          error instanceof TvDirectorPermissionError
        ) {
          return reply.code(403).send({
            status: 'error',
            message: 'Participant television selection not authorized'
          });
        }

        request.log.error(
          { error },
          'Participant television selection verification failed'
        );

        return reply.code(503).send({
          status: 'error',
          message: 'Participant television selection unavailable'
        });
      }
    }
  );
}
