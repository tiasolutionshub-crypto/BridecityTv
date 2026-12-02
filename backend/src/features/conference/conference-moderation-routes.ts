import type { FastifyInstance } from 'fastify';
import { SESSION_COOKIE_NAME } from '../auth/session-cookie';
import { validateSession } from '../auth/session-service';
import { ProgrammePermissionError } from '../programme/programme-authorization';
import {
  listWaitingAdmissions,
  listAdmittedParticipants,
  decideConferenceAdmission,
  ConferenceModerationError
} from './conference-moderation-service';

import {
  changeParticipantMediaPermission,
  MicrophoneModerationError
} from './conference-microphone-service';
import type {
  ParticipantMediaPermission
} from './conference-microphone-service';
import {
  ConferenceParticipantRemovalError,
  removeConferenceParticipant
} from './conference-participant-removal-service';

type RoomParams = {
  roomId: string;
};

type DecisionParams = RoomParams & {
  admissionId: string;
};

type MediaPermissionBody = {
  enabled: boolean;
  media?: ParticipantMediaPermission;
};

type DecisionBody = {
  decision: 'admitted' | 'denied';
};

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function registerMediaPermissionRoute(
  app: FastifyInstance,
  path: string,
  fixedMedia?: ParticipantMediaPermission
): void {
  app.post<{
    Params: DecisionParams;
    Body: MediaPermissionBody;
  }>(
    path,
    {
      onRequest: app.csrfProtection,
      config: {
        rateLimit: {
          max: 20,
          timeWindow: '15 minutes'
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

        const { roomId, admissionId } = request.params;
        const media = fixedMedia ?? request.body?.media;
        const enabled = request.body?.enabled;

        if (
          !UUID_PATTERN.test(roomId) ||
          !UUID_PATTERN.test(admissionId) ||
          (media !== 'microphone' &&
            media !== 'camera' &&
            media !== 'screenShare') ||
          (fixedMedia !== undefined &&
            request.body?.media !== undefined &&
            request.body.media !== fixedMedia) ||
          typeof enabled !== 'boolean'
        ) {
          return reply.code(400).send({
            status: 'error',
            message: 'Invalid participant media permission request'
          });
        }

        await changeParticipantMediaPermission(
          session.user.id,
          roomId,
          admissionId,
          media,
          enabled
        );

        return reply.send({
          status: 'success',
          media,
          enabled,
          ...(media === 'microphone'
            ? { microphoneEnabled: enabled }
            : {})
        });
      } catch (error) {
        if (error instanceof ProgrammePermissionError) {
          return reply.code(403).send({
            status: 'error',
            message: 'Moderator permission denied'
          });
        }

        if (error instanceof MicrophoneModerationError) {
          return reply.code(error.statusCode).send({
            status: 'error',
            message: error.message
          });
        }

        request.log.error(error, 'Participant media permission update failed');

        return reply.code(503).send({
          status: 'error',
          message: 'Participant media permission update temporarily unavailable'
        });
      }
    }
  );
}

export function registerConferenceModerationRoutes(
  app: FastifyInstance
): void {
  registerMediaPermissionRoute(
    app,
    '/api/v1/conferences/:roomId/admissions/:admissionId/microphone',
    'microphone'
  );
  registerMediaPermissionRoute(
    app,
    '/api/v1/conferences/:roomId/admissions/:admissionId/media-permission'
  );

  app.post<{ Params: DecisionParams }>(
    '/api/v1/conferences/:roomId/admissions/:admissionId/removal',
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

        const { roomId, admissionId } = request.params;

        if (
          !UUID_PATTERN.test(roomId) ||
          !UUID_PATTERN.test(admissionId)
        ) {
          return reply.code(400).send({
            status: 'error',
            message: 'Invalid participant removal request'
          });
        }

        await removeConferenceParticipant(
          session.user.id,
          roomId,
          admissionId
        );

        return reply.send({ status: 'success' });
      } catch (error) {
        if (error instanceof ProgrammePermissionError) {
          return reply.code(403).send({
            status: 'error',
            message: 'Moderator permission denied'
          });
        }

        if (error instanceof ConferenceParticipantRemovalError) {
          return reply.code(error.statusCode).send({
            status: 'error',
            message: error.message
          });
        }

        request.log.error(error, 'Participant removal failed');

        return reply.code(503).send({
          status: 'error',
          message: 'Participant removal temporarily unavailable'
        });
      }
    }
  );

  app.get<{ Params: RoomParams }>(
    '/api/v1/conferences/:roomId/waiting-admissions',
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

        if (!UUID_PATTERN.test(request.params.roomId)) {
          return reply.code(400).send({
            status: 'error',
            message: 'Invalid room ID'
          });
        }

        const admissions = await listWaitingAdmissions(
          session.user.id,
          request.params.roomId
        );

        return reply.send({
          status: 'success',
          admissions
        });
      } catch (error) {
        if (error instanceof ProgrammePermissionError) {
          return reply.code(403).send({
            status: 'error',
            message: 'Moderator permission denied'
          });
        }

        request.log.error(error, 'Waiting admissions failed');

        return reply.code(503).send({
          status: 'error',
          message: 'Waiting admissions temporarily unavailable'
        });
      }
    }
  );

  app.get<{ Params: RoomParams }>(
    '/api/v1/conferences/:roomId/admitted-participants',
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

        if (!UUID_PATTERN.test(request.params.roomId)) {
          return reply.code(400).send({
            status: 'error',
            message: 'Invalid room ID'
          });
        }

        const participants = await listAdmittedParticipants(
          session.user.id,
          request.params.roomId
        );

        return reply.send({
          status: 'success',
          participants
        });
      } catch (error) {
        if (error instanceof ProgrammePermissionError) {
          return reply.code(403).send({
            status: 'error',
            message: 'Moderator permission denied'
          });
        }

        request.log.error(error, 'Admitted participants failed');

        return reply.code(503).send({
          status: 'error',
          message: 'Admitted participants temporarily unavailable'
        });
      }
    }
  );

  app.post<{
    Params: DecisionParams;
    Body: DecisionBody;
  }>(
    '/api/v1/conferences/:roomId/admissions/:admissionId/decision',
    {
      onRequest: app.csrfProtection,
      config: {
        rateLimit: {
          max: 20,
          timeWindow: '15 minutes'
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

        const { roomId, admissionId } = request.params;
        const decision = request.body?.decision;

        if (
          !UUID_PATTERN.test(roomId) ||
          !UUID_PATTERN.test(admissionId) ||
          (decision !== 'admitted' && decision !== 'denied')
        ) {
          return reply.code(400).send({
            status: 'error',
            message: 'Invalid admission decision'
          });
        }

        const admission = await decideConferenceAdmission(
          session.user.id,
          roomId,
          admissionId,
          decision
        );

        return reply.send({
          status: 'success',
          admission
        });
      } catch (error) {
        if (error instanceof ProgrammePermissionError) {
          return reply.code(403).send({
            status: 'error',
            message: 'Moderator permission denied'
          });
        }

        if (error instanceof ConferenceModerationError) {
          return reply.code(error.statusCode).send({
            status: 'error',
            message: error.message
          });
        }

        request.log.error(error, 'Admission decision failed');

        return reply.code(503).send({
          status: 'error',
          message: 'Admission decision temporarily unavailable'
        });
      }
    }
  );

}
