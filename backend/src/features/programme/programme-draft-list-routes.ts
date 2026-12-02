import type { FastifyInstance } from 'fastify';
import { db } from '../../shared/database';
import { SESSION_COOKIE_NAME } from '../auth/session-cookie';
import { validateSession } from '../auth/session-service';

export function registerProgrammeDraftListRoute(
  app: FastifyInstance
): void {
  app.get('/api/v1/programmes/my-drafts', async (request, reply) => {
    reply.header('Cache-Control', 'no-store');

    const token = request.cookies[SESSION_COOKIE_NAME];

    let session;

    try {
      session = await validateSession(token);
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

    try {
      const result = await db.query(
        `SELECT
           p.id,
           p.title,
           p.description,
           p.category,
           p.starts_at AS "startsAt",
           p.ends_at AS "endsAt",
           p.timezone,
           p.capacity,
           p.visibility,
           p.access_policy AS "accessPolicy",
           p.admission_policy AS "admissionPolicy",
           p.status
         FROM public.programmes AS p
         JOIN public.users AS u
           ON u.id = p.moderator_id
         JOIN public.platform_roles AS pr
           ON pr.user_id = u.id
         WHERE p.moderator_id = $1
           AND p.status = 'draft'
           AND u.status = 'active'
           AND u.email_verified_at IS NOT NULL
           AND pr.role = 'approved_moderator'
           AND pr.revoked_at IS NULL
         ORDER BY p.starts_at ASC, p.id ASC
         LIMIT 100`,
        [session.user.id]
      );

      return reply.code(200).send({
        status: 'success',
        programmes: result.rows,
        count: result.rowCount
      });
    } catch (error) {
      request.log.error(error, 'Draft listing failed');

      return reply.code(503).send({
        status: 'error',
        message: 'Draft programme listing temporarily unavailable'
      });
    }
  });
}
