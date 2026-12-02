import type { FastifyInstance } from 'fastify';
import { db } from '../../shared/database';
import { requireTvDirector } from './tv-director-authorization';
import { SESSION_COOKIE_NAME } from '../auth/session-cookie';
import { validateSession } from '../auth/session-service';
import { prepareConferenceTvControl } from './conference-tv-control-service';
import { executeConferenceTvSwitch } from './conference-tv-backend-client';
import {
  cancelConferenceTvTransition,
  commitConferenceTvTransition,
  ConferenceTvTransitionClientError,
  prepareConferenceTvTransition
} from './conference-tv-transition-client';
import { verifyParticipantTvAuthorization } from './conference-participant-tv-authorization-service';
import { verifyConferenceTvReporterOwnership } from './conference-tv-reporter-ownership-client';

import { requestConferenceTvAdmission } from './conference-tv-admission-client';
import {
  revokeConferenceTvAdmission
} from './conference-tv-revocation-client';
import { validateConferenceTvParticipantAdmission } from './conference-tv-participant-admission-contract';
import { verifyParticipantTvSelection } from './conference-participant-tv-selection-service';
import { requireConferenceTvEligibility } from './conference-tv-authorization';
import { hasPersistentTvConsent } from './conference-tv-persistent-consent';
import {
  ConferenceTvTransitionLockError,
  withConferenceTvTransitionLock
} from './conference-tv-transition-lock';

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type ConferenceTvControlDependencies = {
  validateSession: typeof validateSession;
  authorizeControl: typeof prepareConferenceTvControl;
  executeSwitch: typeof executeConferenceTvSwitch;
  verifyParticipant: typeof verifyParticipantTvAuthorization;
  verifyReporter: typeof verifyConferenceTvReporterOwnership;
  prepareTransition: typeof prepareConferenceTvTransition;
  commitTransition: typeof commitConferenceTvTransition;
  cancelTransition: typeof cancelConferenceTvTransition;
  withRoomLock: typeof withConferenceTvTransitionLock;
};

export function registerConferenceTvControlRoutes(
  app: FastifyInstance,
  overrides: Partial<ConferenceTvControlDependencies> = {}
): void {
  const dependencies: ConferenceTvControlDependencies = {
    validateSession,
    authorizeControl: prepareConferenceTvControl,
    executeSwitch: executeConferenceTvSwitch,
    verifyParticipant: verifyParticipantTvAuthorization,
    verifyReporter: verifyConferenceTvReporterOwnership,
    prepareTransition: prepareConferenceTvTransition,
    commitTransition: commitConferenceTvTransition,
    cancelTransition: cancelConferenceTvTransition,
    withRoomLock: withConferenceTvTransitionLock,
    ...overrides
  };

  // TV-15F: Read-only, Director-authorized consent discovery.
  app.get<{
    Params: { roomId: string };
    Querystring: { broadcastSessionId?: string };
  }>(
    '/api/v1/conferences/:roomId/participant-tv-eligible',
    {
      config: {
        rateLimit: {
          max: 20,
          timeWindow: '1 minute'
        }
      }
    },
    async (request, reply) => {
      reply.header('Cache-Control', 'no-store');

      const { roomId } = request.params;
      const broadcastSessionId =
        request.query.broadcastSessionId;

      if (
        !UUID_PATTERN.test(roomId) ||
        typeof broadcastSessionId !== 'string' ||
        !UUID_PATTERN.test(broadcastSessionId)
      ) {
        return reply.code(400).send({
          status: 'error',
          message: 'Invalid conference or broadcast session'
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

        const result = await db.query<{ participant_id: string }>(
          `SELECT DISTINCT ca.user_id AS participant_id
           FROM public.broadcast_sessions bs
           JOIN public.broadcast_requests br
             ON br.id = bs.request_id
           JOIN public.broadcast_authorizations ba
             ON ba.request_id = br.id
           JOIN public.conference_rooms cr
             ON cr.programme_id = br.programme_id
           JOIN public.conference_admissions ca
             ON ca.room_id = cr.id
           JOIN public.broadcast_participant_notices bpn
             ON bpn.admission_id = ca.id
            AND bpn.broadcast_session_id = bs.id
           WHERE bs.id = $1
             AND bs.director_id = $2
             AND cr.id = $3
             AND cr.status = 'open'
             AND br.status = 'approved'
             AND ba.revoked_at IS NULL
             AND ba.notes = 'conference-room:' || cr.id::text
             AND bs.ended_at IS NULL
             AND ca.status = 'admitted'
             AND bpn.consent_status = 'granted'
           ORDER BY participant_id`,
          [broadcastSessionId, session.user.id, roomId]
        );

        // A zero-row result is not evidence that the
        // Director owns an eligible session. Verify separately.
        const ownership = await db.query(
          `SELECT 1
           FROM public.broadcast_sessions bs
           JOIN public.broadcast_requests br
             ON br.id = bs.request_id
           JOIN public.broadcast_authorizations ba
             ON ba.request_id = br.id
           JOIN public.conference_rooms cr
             ON cr.programme_id = br.programme_id
           WHERE bs.id = $1
             AND bs.director_id = $2
             AND cr.id = $3
             AND cr.status = 'open'
             AND br.status = 'approved'
             AND ba.revoked_at IS NULL
             AND ba.notes = 'conference-room:' || cr.id::text
             AND bs.ended_at IS NULL
           LIMIT 1`,
          [broadcastSessionId, session.user.id, roomId]
        );

        if (ownership.rows.length !== 1) {
          return reply.code(403).send({
            status: 'error',
            message: 'TV discovery not authorized'
          });
        }

        return reply.code(200).send({
          status: 'success',
          roomId,
          broadcastSessionId,
          participantIds: result.rows.map(
            row => row.participant_id
          )
        });
      } catch (error) {
        request.log.error(
          { error },
          'Conference TV participant discovery failed'
        );

        return reply.code(503).send({
          status: 'error',
          message: 'TV participant discovery unavailable'
        });
      }
    }
  );


  app.post<{
    Params: { roomId: string };
    Body: {
      broadcastSessionId?: string;
      participantId?: string;
    };
  }>(
    '/api/v1/conferences/:roomId/tv-admission',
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

      const { roomId } = request.params;

      if (!UUID_PATTERN.test(roomId)) {
        return reply.code(400).send({
          status: 'error',
          message: 'Invalid conference room'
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
        await requireConferenceTvEligibility(
          session.user.id,
          roomId
        );

        const authorized = await hasPersistentTvConsent(
          session.user.id,
          roomId
        );

        if (!authorized) {
          return reply.code(403).send({
            status: 'error',
            message: 'TV broadcast authorization required'
          });
        }
      } catch {
        return reply.code(403).send({
          status: 'error',
          message: 'Conference TV admission not authorized'
        });
      }

      // Participant-specific authorization is mandatory.
      // The TV server remains independently fail-closed.
      let admissionContext;

      try {
        const context =
          validateConferenceTvParticipantAdmission({
            roomId,
            broadcastSessionId:
              request.body?.broadcastSessionId,
            participantId:
              request.body?.participantId
          });

        await verifyParticipantTvSelection(
          session.user.id,
          context.roomId,
          context.broadcastSessionId,
          context.participantId
        );

        admissionContext = context;
      } catch {
        return reply.code(403).send({
          status: 'error',
          message:
            'Participant television admission not authorized'
        });
      }

      try {
        if (!admissionContext) {
          throw new Error('Validated admission context unavailable');
        }

        const context = admissionContext;

        const admission = await requestConferenceTvAdmission(
          context.roomId,
          context.broadcastSessionId,
          context.participantId
        );

        try {
          await verifyParticipantTvSelection(
            session.user.id,
            context.roomId,
            context.broadcastSessionId,
            context.participantId
          );
        } catch (authorizationError) {
          try {
            await revokeConferenceTvAdmission({
              roomId: context.roomId,
              broadcastSessionId: context.broadcastSessionId,
              participantId: context.participantId
            });
          } catch (revocationError) {
            request.log.error(
              { revocationError },
              'Failed to revoke stale TV admission'
            );
          }

          throw authorizationError;
        }

        return reply.code(200).send({
          status: 'success',
          roomId,
          ...admission
        });
      } catch (error) {
        const errorMessage =
          error instanceof Error
            ? error.message
            : 'Unknown admission failure';

        const safeErrorCategory =
          /^Development TV admission rejected: HTTP (400|401|403|404|409|429|500|502|503|504)$/.test(errorMessage)
            ? errorMessage
            : 'Development TV admission internal failure';

        request.log.error(
          { admissionFailure: safeErrorCategory },
          'Development TV admission service unavailable'
        );

        return reply.code(503).send({
          status: 'error',
          message: 'Development TV admission unavailable'
        });
      }
    }
  );
  app.post<{
    Params: { roomId: string };
    Body: {
      action?: string;
      reporterId?: string;
      broadcastSessionId?: string;
      participantId?: string;
      transitionId?: string;
    };
  }>(
    '/api/v1/conferences/:roomId/tv-control',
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

      const { roomId } = request.params;
      const {
        action,
        reporterId,
        broadcastSessionId,
        participantId,
        transitionId
      } = request.body ?? {};

      if (
        !UUID_PATTERN.test(roomId) ||
        (action !== 'take-live' &&
          action !== 'stop-live' &&
          action !== 'prepare-switch' &&
          action !== 'commit-switch' &&
          action !== 'cancel-switch') ||
        typeof reporterId !== 'string' ||
        reporterId.length === 0 ||
        reporterId.length > 128 ||
        ((action === 'commit-switch' || action === 'cancel-switch') &&
          (typeof transitionId !== 'string' ||
            !UUID_PATTERN.test(transitionId)))
      ) {
        return reply.code(400).send({
          status: 'error',
          message: 'Invalid conference TV control request'
        });
      }

      let session;

      try {
        session = await dependencies.validateSession(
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
        await dependencies.authorizeControl(
          {
            action,
            roomId,
            reporterId,
            moderatorId: session.user.id
          },
          session.user.id
        );

        return await dependencies.withRoomLock(roomId, async () => {
          const result = await dependencies.authorizeControl(
            {
              action,
              roomId,
              reporterId,
              moderatorId: session.user.id
            },
            session.user.id
          );

          if (
            action === 'take-live' ||
            action === 'prepare-switch' ||
            action === 'commit-switch'
          ) {
            if (
              typeof broadcastSessionId !== 'string' ||
              typeof participantId !== 'string'
            ) {
              return reply.code(403).send({
                status: 'error',
                message: 'Participant television authorization required'
              });
            }

            await dependencies.verifyParticipant(
              session.user.id,
              {
                roomId,
                broadcastSessionId,
                participantId,
                reporterId
              }
            );
          }

          if (action === 'prepare-switch') {
            const preparation = await dependencies.prepareTransition(
              roomId,
              reporterId,
              broadcastSessionId!,
              participantId!
            );

            return reply.code(200).send({
              status: 'success',
              ...result,
              ...preparation
            });
          }

          if (action === 'commit-switch') {
            const transition = await dependencies.commitTransition(
              roomId,
              reporterId,
              broadcastSessionId!,
              participantId!,
              transitionId!
            );

            return reply.code(200).send({
              status: 'success',
              ...result,
              ...transition
            });
          }

          if (action === 'cancel-switch') {
            const reporterVerified =
              await dependencies.verifyReporter(
                roomId,
                reporterId
              );

            if (!reporterVerified) {
              return reply.code(403).send({
                status: 'error',
                message: 'Conference reporter ownership could not be verified'
              });
            }

            const cancellation = await dependencies.cancelTransition(
              roomId,
              reporterId,
              transitionId!
            );

            return reply.code(200).send({
              status: 'success',
              ...result,
              ...cancellation
            });
          }

          const switching = await dependencies.executeSwitch(
            roomId,
            reporterId,
            action,
            action === 'take-live' ? broadcastSessionId : undefined,
            action === 'take-live' ? participantId : undefined
          );

          return reply.code(200).send({
            status: 'success',
            ...result,
            ...switching
          });
        });
      } catch (error) {
        request.log.warn(
          { error },
          'Conference TV control preparation rejected'
        );

        if (error instanceof ConferenceTvTransitionClientError) {
          return reply.code(error.statusCode).send({
            status: 'error',
            message: error.message,
            outcomeUnknown: error.outcomeUnknown
          });
        }

        if (error instanceof ConferenceTvTransitionLockError) {
          return reply.code(error.statusCode).send({
            status: 'error',
            message: error.message
          });
        }

        if (error instanceof AggregateError) {
          request.log.error(
            { error },
            'Conference TV transition coordination failed'
          );
          return reply.code(503).send({
            status: 'error',
            message: 'Conference TV transition coordination unavailable'
          });
        }

        return reply.code(403).send({
          status: 'error',
          message: 'Conference TV control not authorized'
        });
      }
    }
  );
}
