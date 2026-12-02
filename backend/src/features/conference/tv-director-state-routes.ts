import { requestTvDirectorAdmission } from './tv-director-admission-client';
import { callTvDirectorReporter } from './tv-director-control-client';
/**
 * Bride City Connect V2
 * Authenticated Programme Director state API.
 *
 * Development only.
 */

import type { FastifyInstance } from 'fastify';

import { validateSession } from '../auth/session-service';
import { SESSION_COOKIE_NAME } from '../auth/session-cookie';

import {
  requireTvDirector,
  TvDirectorPermissionError
} from './tv-director-authorization';

import {
  fetchTvDirectorState
} from './tv-director-state-client';

export function registerTvDirectorStateRoutes(
  app: FastifyInstance
): void {
  app.get(
    '/api/v1/tv-director/state',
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
            message: 'TV Director permission required'
          });
        }

        return reply.code(503).send({
          status: 'error',
          message: 'Director authorization unavailable'
        });
      }

      try {
        const state = await fetchTvDirectorState();

        return reply.code(200).send({
          status: 'success',
          ...state
        });
      } catch {
        return reply.code(503).send({
          status: 'error',
          message: 'Director television state unavailable'
        });
      }
    }
  );


  app.post(
    '/api/v1/tv-director/admission',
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
      } catch {
        return reply.code(403).send({
          status: 'error',
          message: 'TV Director authorization required'
        });
      }

      try {
        const admission = await requestTvDirectorAdmission();

        return reply.code(200).send({
          status: 'success',
          ...admission
        });
      } catch (error) {
        request.log.warn(
          { error },
          'Director admission request failed'
        );

        return reply.code(409).send({
          status: 'error',
          message: 'Director admission unavailable'
        });
      }
    }
  );

  app.post<{
    Body: { reporterId?: string };
  }>(
    '/api/v1/tv-director/call',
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

      const { reporterId } = request.body ?? {};

      if (
        typeof reporterId !== 'string' ||
        reporterId.length === 0 ||
        reporterId.length > 128
      ) {
        return reply.code(400).send({
          status: 'error',
          message: 'Invalid reporter ID'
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
      } catch {
        return reply.code(403).send({
          status: 'error',
          message: 'TV Director authorization required'
        });
      }

      try {
        const result = await callTvDirectorReporter(reporterId);

        return reply.code(200).send(result);
      } catch (error) {
        request.log.warn(
          { error },
          'Director CALL request failed'
        );

        return reply.code(409).send({
          status: 'error',
          message: 'Director CALL could not be completed'
        });
      }
    }
  );



  // Development-only authenticated Director transmission controls.
  // Conference-owned transmissions remain protected by the TV server.
  for (const action of ['take-live', 'stop-live'] as const) {
    app.post<{
      Body: { reporterId?: string };
    }>(
      `/api/v1/tv-director/${action}`,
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

        const { reporterId } = request.body ?? {};

        if (
          typeof reporterId !== 'string' ||
          reporterId.length === 0 ||
          reporterId.length > 128
        ) {
          return reply.code(400).send({
            status: 'error',
            message: 'Invalid reporter ID'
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
        } catch {
          return reply.code(403).send({
            status: 'error',
            message: 'TV Director authorization required'
          });
        }

        try {
          const result = await callTvDirectorReporter(
            reporterId,
            action
          );

          return reply.code(200).send(result);
        } catch (error) {
          request.log.warn(
            { error, action },
            'Director transmission control failed'
          );

          return reply.code(409).send({
            status: 'error',
            message: 'Director transmission control unavailable'
          });
        }
      }
    );
  }

  app.post<{
    Body: { reporterId?: string };
  }>(
    '/api/v1/tv-director/preview',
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

      const { reporterId } = request.body ?? {};

      if (
        typeof reporterId !== 'string' ||
        reporterId.length === 0 ||
        reporterId.length > 128
      ) {
        return reply.code(400).send({
          status: 'error',
          message: 'Invalid reporter ID'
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
      } catch {
        return reply.code(403).send({
          status: 'error',
          message: 'TV Director authorization required'
        });
      }

      try {
        const result = await callTvDirectorReporter(
          reporterId,
          'preview'
        );

        return reply.code(200).send(result);
      } catch (error) {
        request.log.warn(
          { error },
          'Director PREVIEW request failed'
        );

        return reply.code(409).send({
          status: 'error',
          message: 'Director PREVIEW could not be completed'
        });
      }
    }
  );

}
