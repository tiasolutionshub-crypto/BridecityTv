import type { FastifyInstance } from 'fastify';
import { db } from '../../shared/database';
import { SESSION_COOKIE_NAME } from '../auth/session-cookie';
import { validateSession } from '../auth/session-service';
import {
  requireTvDirector,
  TvDirectorPermissionError
} from './tv-director-authorization';
import {
  ConferenceTvAuthorizationError
} from './conference-tv-authorization';
import {
  ConferenceBroadcastSessionError
} from './conference-tv-broadcast-session-service';
import {
  prepareConferenceBroadcastSession
} from './conference-tv-session-preparation';

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function registerConferenceTvSessionPreparationRoutes(
  app: FastifyInstance
): void {
  app.post<{
    Params: { roomId: string };
  }>(
    '/api/v1/conferences/:roomId/tv-session/prepare',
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

      const { roomId } = request.params;

      if (!UUID_PATTERN.test(roomId)) {
        return reply.code(400).send({
          status: 'error',
          message: 'Invalid conference room'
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
        await requireTvDirector(session.user.id);
      } catch (error) {
        if (error instanceof TvDirectorPermissionError) {
          return reply.code(403).send({
            status: 'error',
            message: 'TV Director authorization required'
          });
        }

        request.log.error(
          { err: error },
          'TV Director authorization unavailable'
        );

        return reply.code(503).send({
          status: 'error',
          message: 'Director authorization unavailable'
        });
      }

      try {
        const result = await db.query<{
          moderator_id: string;
        }>(
          `SELECT p.moderator_id
           FROM public.conference_rooms cr
           JOIN public.programmes p
             ON p.id = cr.programme_id
           WHERE cr.id = $1
           LIMIT 1`,
          [roomId]
        );

        const moderatorId = result.rows[0]?.moderator_id;

        if (!moderatorId) {
          return reply.code(403).send({
            status: 'error',
            message: 'Conference not eligible'
          });
        }

        const prepared =
          await prepareConferenceBroadcastSession(
            moderatorId,
            session.user.id,
            roomId
          );

        return reply.code(200).send({
          status: 'success',
          broadcastSessionId: prepared.broadcastSessionId,
          broadcasting: false
        });
      } catch (error) {
        if (
          error instanceof ConferenceTvAuthorizationError ||
          error instanceof TvDirectorPermissionError
        ) {
          return reply.code(403).send({
            status: 'error',
            message: 'Broadcast session preparation not authorized'
          });
        }

        if (error instanceof ConferenceBroadcastSessionError) {
          request.log.warn(
            { err: error },
            'Broadcast session preparation rejected'
          );

          return reply.code(409).send({
            status: 'error',
            message: 'Broadcast session unavailable or conflicting'
          });
        }

        request.log.error(
          { err: error },
          'Broadcast session preparation service failure'
        );

        return reply.code(503).send({
          status: 'error',
          message: 'Broadcast session preparation unavailable'
        });
      }
    }
  );
}
