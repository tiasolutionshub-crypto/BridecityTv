import type { FastifyInstance } from 'fastify';

import { db } from '../../shared/database';
import { SESSION_COOKIE_NAME } from '../auth/session-cookie';
import { validateSession } from '../auth/session-service';

const allowedActions = [
  'admin.role.approved',
  'admin.role.revoked',
  'admin.user.suspended',
  'admin.user.reactivated',
  'admin.moderator.approved',
  'admin.moderator.rejected',
  'admin.super_admin.initialized'
];

function validDate(value: unknown): value is string {
  if (
    typeof value !== 'string' ||
    !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value)
  ) {
    return false;
  }

  const date = new Date(value + 'T00:00:00Z');

  return (
    !Number.isNaN(date.getTime()) &&
    date.toISOString().slice(0, 10) === value &&
    value >= '1900-01-01' &&
    value <= '9999-12-30'
  );
}

export function registerAdminAuditRoutes(
  app: FastifyInstance
): void {

  app.get(
    '/api/v1/admin/audit-events',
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
        const session = await validateSession(
          request.cookies[SESSION_COOKIE_NAME]
        );

        if (!session) {
          return reply.code(401).send({
            status: 'error',
            message: 'Authentication required'
          });
        }

        const roles = session.user.roles;

        const isSuperAdmin =
          roles.includes('super_admin');

        const isAdmin =
          roles.includes('admin');

        if (!isSuperAdmin && !isAdmin) {
          return reply.code(403).send({
            status: 'error',
            message: 'Administrative permission required'
          });
        }

        const query = request.query as {
          page?: unknown;
          action?: unknown;
          resourceType?: unknown;
          from?: unknown;
          to?: unknown;
        };

        const page = Number(query.page ?? 1);

        if (
          !Number.isInteger(page) ||
          page < 1 ||
          page > 10000
        ) {
          return reply.code(400).send({
            status: 'error',
            message: 'Invalid page number'
          });
        }

        const action = query.action ?? null;

        if (
          action !== null &&
          (
            typeof action !== 'string' ||
            !allowedActions.includes(action)
          )
        ) {
          return reply.code(400).send({
            status: 'error',
            message: 'Invalid audit action filter'
          });
        }

        const resourceType =
          query.resourceType ?? null;

        if (
          resourceType !== null &&
          resourceType !== 'user' &&
          resourceType !== 'moderator_application'
        ) {
          return reply.code(400).send({
            status: 'error',
            message: 'Invalid resource type filter'
          });
        }

        const from = query.from ?? null;
        const to = query.to ?? null;

        if (
          (from !== null && !validDate(from)) ||
          (to !== null && !validDate(to))
        ) {
          return reply.code(400).send({
            status: 'error',
            message: 'Dates must use YYYY-MM-DD format'
          });
        }

        if (
          typeof from === 'string' &&
          typeof to === 'string' &&
          from > to
        ) {
          return reply.code(400).send({
            status: 'error',
            message: 'Invalid date range'
          });
        }

        const limit = 50;
        const offset = (page - 1) * limit;

        const result = await db.query(
          `SELECT
             ae.id::text AS id,
             ae.actor_id,
             u.display_name AS actor_name,
             ae.action,
             ae.resource_type,
             ae.resource_id,
             ae.details,
             ae.created_at
           FROM public.audit_events ae
           LEFT JOIN public.users u
             ON u.id = ae.actor_id
           WHERE ae.action = ANY($1::text[])
             AND (
               $2::boolean = TRUE
               OR ae.actor_id = $3::uuid
             )
             AND (
               $4::text IS NULL
               OR ae.action = $4
             )
             AND (
               $5::text IS NULL
               OR ae.resource_type = $5
             )
             AND (
               $6::date IS NULL
               OR ae.created_at >=
                 ($6::date::timestamp AT TIME ZONE 'UTC')
             )
             AND (
               $7::date IS NULL
               OR ae.created_at <
                 (($7::date + 1)::timestamp AT TIME ZONE 'UTC')
             )
           ORDER BY ae.created_at DESC, ae.id DESC
           LIMIT $8 OFFSET $9`,
          [
            allowedActions,
            isSuperAdmin,
            session.user.id,
            action,
            resourceType,
            from,
            to,
            limit + 1,
            offset
          ]
        );

        return reply.send({
          status: 'success',
          scope: isSuperAdmin ? 'all' : 'own',
          events: result.rows.slice(0, limit),
          pagination: {
            page,
            limit,
            hasMore: result.rows.length > limit
          }
        });

      } catch (error) {
        request.log.error(
          'Administrative audit retrieval failed'
        );

        return reply.code(503).send({
          status: 'error',
          message: 'Administrative audit service temporarily unavailable'
        });
      }
    }
  );
}
