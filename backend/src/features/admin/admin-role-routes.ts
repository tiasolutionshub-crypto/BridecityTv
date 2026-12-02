import type { FastifyInstance } from 'fastify';

import { SESSION_COOKIE_NAME } from '../auth/session-cookie';
import { validateSession } from '../auth/session-service';

import {
  changePlatformRole,
  AdminRoleError,
  type ManagedRole
} from './admin-role-service';

export function registerAdminRoleRoutes(
  app: FastifyInstance
): void {

  app.post(
    '/api/v1/admin/users/:userId/roles',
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
          role?: unknown;
          action?: unknown;
        } | null;

        if (
          !body ||
          typeof body !== 'object' ||
          typeof body.role !== 'string' ||
          !['admin', 'approved_moderator', 'tv_director']
            .includes(body.role) ||
          (body.action !== 'approve' &&
           body.action !== 'revoke')
        ) {
          return reply.code(400).send({
            status: 'error',
            message: 'Invalid role or administrative action'
          });
        }

        const result = await changePlatformRole(
          session.user.id,
          params.userId,
          body.role as ManagedRole,
          body.action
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
          'Administrative role operation failed'
        );

        return reply.code(503).send({
          status: 'error',
          message: 'Role management temporarily unavailable'
        });
      }
    }
  );
}
