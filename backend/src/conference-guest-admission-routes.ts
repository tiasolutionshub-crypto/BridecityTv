import type { FastifyInstance } from 'fastify';

import {
  SESSION_COOKIE_OPTIONS
} from './session-cookie';
import {
  ConferenceGuestAdmissionError,
  GUEST_IDENTITY_COOKIE_NAME,
  readGuestIdentityCookie,
  requireGuestIdentityCookieSecret,
  requestGuestConferenceAdmission,
  signGuestIdentityCookie
} from './conference-guest-admission-service';

export function registerConferenceGuestAdmissionRoutes(
  app: FastifyInstance
): void {
  app.post<{ Params: { roomId: string } }>(
    '/api/v1/conferences/:roomId/guest-admission',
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

      const body = request.body;
      if (
        typeof body !== 'object' ||
        body === null ||
        Array.isArray(body) ||
        Object.keys(body).length !== 1 ||
        !('displayName' in body)
      ) {
        return reply.code(400).send({
          status: 'error',
          message: 'A guest display name is required'
        });
      }

      try {
        const cookieSecret = requireGuestIdentityCookieSecret();
        const admission = await requestGuestConferenceAdmission(
          request.params.roomId,
          body.displayName,
          readGuestIdentityCookie(
            request.cookies[GUEST_IDENTITY_COOKIE_NAME]
          )
        );
        const maxAge = Math.max(
          1,
          Math.floor((admission.expiresAt.getTime() - Date.now()) / 1000)
        );

        reply.setCookie(
          GUEST_IDENTITY_COOKIE_NAME,
          signGuestIdentityCookie(
            admission.guestIdentityId,
            cookieSecret
          ),
          {
            ...SESSION_COOKIE_OPTIONS,
            path: '/api/v1/conferences',
            expires: admission.expiresAt,
            maxAge
          }
        );

        return reply.send({
          status: 'success',
          admission: admission.admission,
          displayName: admission.displayName,
          expiresAt: admission.expiresAt
        });
      } catch (error) {
        if (error instanceof ConferenceGuestAdmissionError) {
          return reply.code(error.statusCode).send({
            status: 'error',
            message: error.message
          });
        }
        request.log.error(error, 'Guest conference admission failed');
        return reply.code(503).send({
          status: 'error',
          message: 'Guest admission temporarily unavailable'
        });
      }
    }
  );
}
