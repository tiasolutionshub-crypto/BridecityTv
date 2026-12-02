import type { FastifyInstance } from 'fastify';
import { reissueProgrammeInvitation } from './invitation-reissue';

import { SESSION_COOKIE_NAME } from '../auth/session-cookie';
import { validateSession } from '../auth/session-service';
import {
  issueProgrammeInvitation,
  InvitationInputError,
  InvitationPermissionError,
  InvitationProgrammeNotFoundError,
  InvitationConflictError
} from './invitation-issuance';

import {
  acceptProgrammeInvitation,
  InvitationAcceptanceInputError,
  InvitationAcceptanceDeniedError,
  InvitationAcceptanceConflictError
} from './invitation-acceptance';

export function registerInvitationRoutes(
  app: FastifyInstance
): void {
  app.post<{ Params: { programmeId: string } }>(
    '/api/v1/programmes/:programmeId/invitations',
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

      let session;

      try {
        session = await validateSession(
          request.cookies[SESSION_COOKIE_NAME]
        );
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
        const invitation = await issueProgrammeInvitation(
          session.user.id,
          request.params.programmeId,
          request.body
        );

        // Token is returned only to the authenticated issuer.
        // No email delivery or acceptance occurs in this step.
        return reply.code(201).send({
          status: 'success',
          invitation
        });
      } catch (error) {
        if (error instanceof InvitationInputError) {
          return reply.code(400).send({
            status: 'error',
            message: error.message
          });
        }

        if (error instanceof InvitationProgrammeNotFoundError) {
          return reply.code(404).send({
            status: 'error',
            message: 'Programme not found'
          });
        }

        if (error instanceof InvitationPermissionError) {
          return reply.code(403).send({
            status: 'error',
            message: 'Invitation permission denied'
          });
        }

        if (error instanceof InvitationConflictError) {
          return reply.code(409).send({
            status: 'error',
            message: 'Invitation cannot be issued'
          });
        }

        request.log.error(
          error,
          'Invitation issuance failed'
        );

        return reply.code(503).send({
          status: 'error',
          message: 'Invitation service temporarily unavailable'
        });
      }
    }
  );

  app.post(
    '/api/v1/invitations/accept',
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

      let session;

      try {
        session = await validateSession(
          request.cookies[SESSION_COOKIE_NAME]
        );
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
        const invitation = await acceptProgrammeInvitation(
          session.user.id,
          request.body
        );

        return reply.code(200).send({
          status: 'success',
          invitation
        });
      } catch (error) {
        if (error instanceof InvitationAcceptanceInputError) {
          return reply.code(400).send({
            status: 'error',
            message: error.message
          });
        }

        if (error instanceof InvitationAcceptanceDeniedError) {
          return reply.code(403).send({
            status: 'error',
            message: 'Invitation acceptance denied'
          });
        }

        if (error instanceof InvitationAcceptanceConflictError) {
          return reply.code(409).send({
            status: 'error',
            message: 'Invitation cannot be accepted'
          });
        }

        request.log.error(
          { err: error },
          'Invitation acceptance failed'
        );

        return reply.code(503).send({
          status: 'error',
          message: 'Invitation service temporarily unavailable'
        });
      }
    }
  );


  app.post<{ Params: { programmeId: string } }>(
    '/api/v1/programmes/:programmeId/invitations/reissue',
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

      let session;

      try {
        session = await validateSession(
          request.cookies[SESSION_COOKIE_NAME]
        );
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
        const invitation = await reissueProgrammeInvitation(
          session.user.id,
          request.params.programmeId,
          request.body
        );

        return reply.code(201).send({
          status: 'success',
          invitation
        });
      } catch (error) {
        if (error instanceof InvitationInputError) {
          return reply.code(400).send({
            status: 'error',
            message: error.message
          });
        }

        if (error instanceof InvitationProgrammeNotFoundError) {
          return reply.code(404).send({
            status: 'error',
            message: 'Programme not found'
          });
        }

        if (error instanceof InvitationPermissionError) {
          return reply.code(403).send({
            status: 'error',
            message: 'Invitation permission denied'
          });
        }

        if (error instanceof InvitationConflictError) {
          return reply.code(409).send({
            status: 'error',
            message: 'No replaceable pending invitation found'
          });
        }

        request.log.error(
          { err: error },
          'Invitation reissue failed'
        );

        return reply.code(503).send({
          status: 'error',
          message: 'Invitation service temporarily unavailable'
        });
      }
    }
  );

}
