import type { FastifyInstance } from 'fastify';
import { db } from '../../shared/database';
import { SESSION_COOKIE_NAME } from '../auth/session-cookie';
import { validateSession } from '../auth/session-service';

export function registerConferenceListRoute(
  app: FastifyInstance
): void {
  app.get('/api/v1/conferences', async (request, reply) => {
    reply.header('Cache-Control', 'no-store');

    try {
      const sessionToken =
        request.cookies[SESSION_COOKIE_NAME];

      const session = sessionToken
        ? await validateSession(sessionToken)
        : null;

      const userId = session?.user.id ?? null;

      const result = await db.query(
        `SELECT
           cr.id,
           cr.programme_id AS "programmeId",
           cr.programme_session_id AS "programmeSessionId",
           cr.status,
           ps.status AS "sessionStatus",
           p.admission_policy AS "admissionPolicy",
           cr.opened_at AS "openedAt",
           cr.ended_at AS "endedAt",
           p.title,
           p.description,
           p.starts_at AS "startsAt",
           p.ends_at AS "endsAt",
           p.timezone,
           p.visibility,
           p.access_policy AS "accessPolicy"
         FROM public.conference_rooms AS cr
         JOIN public.programmes AS p
           ON p.id = cr.programme_id
         JOIN public.programme_sessions AS ps
           ON ps.id = cr.programme_session_id
          AND ps.programme_id = p.id
         WHERE p.status = 'published'
           AND (
             p.visibility = 'public'
             OR (
               $1::uuid IS NOT NULL
               AND p.moderator_id = $1::uuid
             )
             OR (
               $1::uuid IS NOT NULL
               AND EXISTS (
                 SELECT 1
                 FROM public.invitations AS i
                 WHERE i.programme_id = p.id
                   AND i.intended_user_id = $1::uuid
                   AND i.status = 'accepted'
                   AND i.accepted_at IS NOT NULL
               )
             )
           )
         ORDER BY p.starts_at ASC, cr.id ASC
         LIMIT 100`,
        [userId]
      );

      return reply.code(200).send({
        status: 'success',
        conferences: result.rows,
        count: result.rowCount
      });
    } catch (error) {
      request.log.error(error, 'Conference listing failed');

      return reply.code(503).send({
        status: 'error',
        message: 'Conference listing temporarily unavailable'
      });
    }
  });
}
