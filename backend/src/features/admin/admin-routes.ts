import type {
  FastifyInstance,
  FastifyRequest
} from 'fastify';

import { db } from '../../shared/database';
import { SESSION_COOKIE_NAME } from '../auth/session-cookie';
import { validateSession } from '../auth/session-service';

async function getSession(request: FastifyRequest) {
  return validateSession(
    request.cookies[SESSION_COOKIE_NAME]
  );
}

export function registerAdminRoutes(
  app: FastifyInstance
): void {

  // Return capabilities for the authenticated user.
  app.get(
    '/api/v1/admin/capabilities',
    async (request, reply) => {
      reply.header('Cache-Control', 'no-store');

      try {
        const session = await getSession(request);

        if (!session) {
          return reply.code(401).send({
            status: 'error',
            message: 'Authentication required'
          });
        }

        const roles = session.user.roles;
        const isSuperAdmin = roles.includes('super_admin');
        const isAdmin = roles.includes('admin');

        return reply.send({
          status: 'success',
          capabilities: {
            isSuperAdmin,
            isAdmin,
            canManageUsers: isSuperAdmin || isAdmin,
            canManageModerators: isSuperAdmin || isAdmin,
            canManageAdministrators: isSuperAdmin,
            canManageTvDirectors: isSuperAdmin
          }
        });
      } catch {
        request.log.error(
          'Administrative capability check failed'
        );

        return reply.code(503).send({
          status: 'error',
          message: 'Administration temporarily unavailable'
        });
      }
    }
  );

  // List and search registered users.
  app.get(
    '/api/v1/admin/users',
    {
      config: {
        rateLimit: {
          max: 60,
          timeWindow: '1 minute'
        }
      }
    },
    async (request, reply) => {
      reply.header('Cache-Control', 'no-store');

      try {
        const session = await getSession(request);

        if (!session) {
          return reply.code(401).send({
            status: 'error',
            message: 'Authentication required'
          });
        }

        const roles = session.user.roles;

        if (
          !roles.includes('super_admin') &&
          !roles.includes('admin')
        ) {
          return reply.code(403).send({
            status: 'error',
            message: 'Administrative permission required'
          });
        }

        const query = request.query as {
          search?: string;
          page?: string;
        };

        const search =
          typeof query.search === 'string'
            ? query.search.trim().slice(0, 100)
            : '';

        const rawPage = Number(query.page ?? 1);

        const page =
          Number.isSafeInteger(rawPage) &&
          rawPage >= 1 &&
          rawPage <= 10000
            ? rawPage
            : 1;

        const limit = 50;
        const offset = (page - 1) * limit;

        const result = await db.query(
          `SELECT
             u.id,
             u.email,
             u.display_name AS "displayName",
             u.status,
             (u.email_verified_at IS NOT NULL)
               AS "emailVerified",
             COALESCE(
               (
                 SELECT array_agg(pr.role ORDER BY pr.role)
                 FROM public.platform_roles pr
                 WHERE pr.user_id = u.id
                   AND pr.revoked_at IS NULL
               ),
               ARRAY[]::text[]
             ) AS roles
           FROM public.users u
           WHERE (
             $1 = ''
             OR strpos(lower(u.email), lower($1)) > 0
             OR strpos(lower(u.display_name), lower($1)) > 0
           )
           ORDER BY u.display_name, u.id
           LIMIT $2 OFFSET $3`,
          [search, limit + 1, offset]
        );

        return reply.send({
          status: 'success',
          users: result.rows.slice(0, limit),
          pagination: {
            page,
            limit,
            hasMore: result.rows.length > limit
          }
        });
      } catch {
        request.log.error(
          'Administrative user listing failed'
        );

        return reply.code(503).send({
          status: 'error',
          message: 'User management temporarily unavailable'
        });
      }
    }
  );
}
