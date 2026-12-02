import type { FastifyInstance } from 'fastify';
import { db } from '../../shared/database';
import { SESSION_COOKIE_NAME } from '../auth/session-cookie';
import { validateSession } from '../auth/session-service';

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type SessionRow = {
  id: string;
};

export function registerConferenceTvSessionDiscoveryRoutes(
  app: FastifyInstance
): void {
  app.get<{
    Params: { roomId: string };
  }>(
    '/api/v1/conferences/:roomId/tv-session/available',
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
        const result = await db.query<SessionRow>(
          `SELECT DISTINCT bs.id
           FROM public.conference_admissions ca
           JOIN public.conference_rooms cr
             ON cr.id = ca.room_id
           JOIN public.broadcast_requests br
             ON br.programme_id = cr.programme_id
           JOIN public.broadcast_authorizations ba
             ON ba.request_id = br.id
           JOIN public.broadcast_sessions bs
             ON bs.request_id = br.id
           WHERE ca.user_id = $1
             AND ca.room_id = $2
             AND ca.status = 'admitted'
             AND cr.status = 'open'
             AND br.status = 'approved'
             AND ba.revoked_at IS NULL
             AND ba.notes = 'conference-room:' || cr.id::text
             AND bs.ended_at IS NULL
           LIMIT 2`,
          [session.user.id, roomId]
        );

        if (result.rows.length > 1) {
          return reply.code(409).send({
            status: 'error',
            message: 'Multiple eligible TV sessions require reconciliation'
          });
        }

        const broadcastSessionId = result.rows[0]?.id ?? null;

        return reply.code(200).send({
          status: 'success',
          roomId,
          broadcastSessionId,
          available: broadcastSessionId !== null,
          broadcasting: false
        });
      } catch (error) {
        request.log.error(
          { err: error },
          'Conference TV session discovery failed'
        );

        return reply.code(503).send({
          status: 'error',
          message: 'TV session discovery unavailable'
        });
      }
    }
  );
}
