import type { FastifyInstance } from 'fastify';

import { SESSION_COOKIE_NAME } from './session-cookie';
import { validateSession } from './session-service';
import { ProgrammePermissionError } from './programme-authorization';
import {
  ProgrammeLifecycleError,
  transitionProgrammeStatus,
  type ProgrammeLifecycleStatus
} from './programme-lifecycle-service';

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const allowedStatuses = new Set<ProgrammeLifecycleStatus>([
  'published',
  'completed',
  'cancelled',
  'suspended'
]);

export function registerProgrammeLifecycleRoutes(
  app: FastifyInstance
): void {
  app.post<{ Params: { programmeId: string } }>(
    '/api/v1/programmes/:programmeId/lifecycle',
    {
      onRequest: app.csrfProtection,
      config: {
        rateLimit: {
          max: 10,
          timeWindow: '15 minutes'
        }
      }
    },
    async (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      let session;

      try {
        session = await validateSession(
          request.cookies[SESSION_COOKIE_NAME]
        );
      } catch (error) {
        request.log.error(error, 'Programme lifecycle authentication failed');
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

      if (!UUID_PATTERN.test(request.params.programmeId)) {
        return reply.code(400).send({
          status: 'error',
          message: 'Invalid programme ID'
        });
      }

      const body = request.body;
      if (
        typeof body !== 'object' ||
        body === null ||
        Array.isArray(body) ||
        Object.keys(body).length !== 1 ||
        !('targetStatus' in body) ||
        typeof body.targetStatus !== 'string' ||
        !allowedStatuses.has(body.targetStatus as ProgrammeLifecycleStatus)
      ) {
        return reply.code(400).send({
          status: 'error',
          message: 'A supported targetStatus is required'
        });
      }

      try {
        const programme = await transitionProgrammeStatus(
          session.user.id,
          request.params.programmeId,
          body.targetStatus as ProgrammeLifecycleStatus
        );
        return reply.send({ status: 'success', programme });
      } catch (error) {
        if (error instanceof ProgrammePermissionError) {
          return reply.code(403).send({
            status: 'error',
            message: 'Programme lifecycle permission denied'
          });
        }
        if (error instanceof ProgrammeLifecycleError) {
          return reply.code(error.statusCode).send({
            status: 'error',
            message: error.message
          });
        }
        request.log.error(error, 'Programme lifecycle transition failed');
        return reply.code(503).send({
          status: 'error',
          message: 'Programme lifecycle service temporarily unavailable'
        });
      }
    }
  );
}
