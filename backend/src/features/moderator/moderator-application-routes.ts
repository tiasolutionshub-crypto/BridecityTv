import type {
  FastifyInstance,
  FastifyRequest,
  FastifyReply
} from 'fastify';

import { db } from '../../shared/database';
import { SESSION_COOKIE_NAME } from '../auth/session-cookie';
import { validateSession } from '../auth/session-service';
import { AdminRoleError } from '../admin/admin-role-service';

import {
  submitModeratorApplication,
  reviewModeratorApplication
} from './moderator-application-service';

async function requireUser(
  request: FastifyRequest
) {
  const session = await validateSession(
    request.cookies[SESSION_COOKIE_NAME]
  );

  if (!session) {
    throw new AdminRoleError(
      401,
      'Authentication required'
    );
  }

  return session.user;
}

async function requireAdministrator(
  request: FastifyRequest
) {
  const user = await requireUser(request);

  if (
    !user.roles.includes('super_admin') &&
    !user.roles.includes('admin')
  ) {
    throw new AdminRoleError(
      403,
      'Administrative permission required'
    );
  }

  return user;
}

function handleError(
  request: FastifyRequest,
  reply: FastifyReply,
  error: unknown
) {
  if (error instanceof AdminRoleError) {
    return reply.code(error.statusCode).send({
      status: 'error',
      message: error.message
    });
  }

  request.log.error(
    'Moderator application operation failed'
  );

  return reply.code(503).send({
    status: 'error',
    message: 'Moderator application service temporarily unavailable'
  });
}

export function registerModeratorApplicationRoutes(
  app: FastifyInstance
): void {

  // Submit a moderator application.

  app.post(
    '/api/v1/moderator/applications',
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

      try {
        const user = await requireUser(request);

        const body = request.body as {
          organization?: unknown;
          motivation?: unknown;
        } | null;

        if (
          !body ||
          typeof body !== 'object' ||
          typeof body.motivation !== 'string' ||
          (
            body.organization !== undefined &&
            body.organization !== null &&
            typeof body.organization !== 'string'
          )
        ) {
          throw new AdminRoleError(
            400,
            'Valid application information required'
          );
        }

        const organization =
          typeof body.organization === 'string'
            ? body.organization
            : null;

        const application =
          await submitModeratorApplication(
            user.id,
            organization,
            body.motivation
          );

        return reply.code(201).send({
          status: 'success',
          application
        });

      } catch (error) {
        return handleError(request, reply, error);
      }
    }
  );

  // View personal application history.

  app.get(
    '/api/v1/moderator/applications',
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
        const user = await requireUser(request);

        const result = await db.query(
          `SELECT
             id,
             organization,
             motivation,
             status,
             created_at,
             reviewed_at,
             decision_note
           FROM public.moderator_applications
           WHERE applicant_id = $1
           ORDER BY created_at DESC, id DESC
           LIMIT 50`,
          [user.id]
        );

        return reply.send({
          status: 'success',
          applications: result.rows
        });

      } catch (error) {
        return handleError(request, reply, error);
      }
    }
  );

  // Administrative application listing.

  app.get(
    '/api/v1/admin/moderator-applications',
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
        await requireAdministrator(request);

        const query = request.query as {
          status?: unknown;
          page?: unknown;
        };

        const status = query.status ?? 'pending';

        if (
          typeof status !== 'string' ||
          ![
            'pending',
            'approved',
            'rejected',
            'withdrawn',
            'all'
          ].includes(status)
        ) {
          throw new AdminRoleError(
            400,
            'Invalid application status filter'
          );
        }

        const page = Number(query.page ?? 1);

        if (
          !Number.isInteger(page) ||
          page < 1 ||
          page > 10000
        ) {
          throw new AdminRoleError(
            400,
            'Invalid page number'
          );
        }

        const limit = 50;
        const offset = (page - 1) * limit;

        const result = await db.query(
          `SELECT
             ma.id,
             ma.applicant_id,
             u.display_name,
             u.email,
             u.status AS account_status,
             ma.organization,
             ma.motivation,
             ma.status,
             ma.created_at,
             ma.reviewed_at,
             ma.decision_note
           FROM public.moderator_applications ma
           JOIN public.users u
             ON u.id = ma.applicant_id
           WHERE ($1 = 'all' OR ma.status = $1)
           ORDER BY ma.created_at DESC, ma.id DESC
           LIMIT $2 OFFSET $3`,
          [status, limit + 1, offset]
        );

        return reply.send({
          status: 'success',
          applications: result.rows.slice(0, limit),
          pagination: {
            page,
            limit,
            hasMore: result.rows.length > limit
          }
        });

      } catch (error) {
        return handleError(request, reply, error);
      }
    }
  );

  // Approve or reject a moderator application.

  app.post(
    '/api/v1/admin/moderator-applications/:applicationId/review',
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

      try {
        const administrator =
          await requireAdministrator(request);

        const params = request.params as {
          applicationId: string;
        };

        const body = request.body as {
          decision?: unknown;
          note?: unknown;
        } | null;

        if (
          !body ||
          typeof body !== 'object' ||
          (
            body.decision !== 'approve' &&
            body.decision !== 'reject'
          ) ||
          typeof body.note !== 'string'
        ) {
          throw new AdminRoleError(
            400,
            'Valid decision and decision note required'
          );
        }

        const result =
          await reviewModeratorApplication(
            administrator.id,
            params.applicationId,
            body.decision,
            body.note
          );

        return reply.send({
          status: 'success',
          result
        });

      } catch (error) {
        return handleError(request, reply, error);
      }
    }
  );
}
