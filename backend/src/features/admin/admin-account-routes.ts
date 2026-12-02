import type { FastifyInstance } from 'fastify';

import { SESSION_COOKIE_NAME } from '../auth/session-cookie';
import { validateSession } from '../auth/session-service';
import { AdminRoleError } from './admin-role-service';
import { changeAccountStatus } from './admin-account-service';

export function registerAdminAccountRoutes(
  app: FastifyInstance
): void {

  app.post(
    '/api/v1/admin/users/:userId/status',
    {
      onRequest: app.csrfProtection,
      config: {
        rateLimit: {
          max: 20,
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

        if (
          !roles.includes('super_admin') &&
          !roles.includes('admin')
        ) {
          return reply.code(403).send({
            status: 'error',
            message: 'Administrative permission required'
          });
        }

        const params = request.params as {
          userId: string;
        };

        const body = request.body as {
          action?: unknown;
          reason?: unknown;
        } | null;

        if (
          !body ||
          typeof body !== 'object' ||
          (
            body.action !== 'suspend' &&
            body.action !== 'reactivate'
          ) ||
          typeof body.reason !== 'string'
        ) {
          return reply.code(400).send({
            status: 'error',
            message: 'Valid account action and reason required'
          });
        }

        const result = await changeAccountStatus(
          session.user.id,
          params.userId,
          body.action,
          body.reason
        );

        return reply.send({
          status: 'success',
          result
        });

      } catch (error) {
        if (error instanceof AdminRoleError) {
          return reply.code(error.statusCode).send({
            status: 'error',
            message: error.message
          });
        }

        request.log.error(
          'Administrative account operation failed'
        );

        return reply.code(503).send({
          status: 'error',
          message: 'Account management temporarily unavailable'
        });
      }
    }
  );
}
