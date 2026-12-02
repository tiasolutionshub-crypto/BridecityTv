import type { FastifyInstance } from 'fastify';
import { readFile } from 'node:fs/promises';
import { timingSafeEqual } from 'node:crypto';
import { db } from '../../shared/database';
import { hasParticipantTvConsent } from './conference-participant-tv-consent-service';

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function secretsMatch(
  supplied: string | undefined,
  expected: string
): boolean {
  if (!supplied || expected.length < 32) {
    return false;
  }

  const a = Buffer.from(supplied);
  const b = Buffer.from(expected);

  return a.length === b.length &&
    timingSafeEqual(a, b);
}

export function registerConferenceTvConnectionVerificationRoutes(
  app: FastifyInstance
): void {
  app.post<{
    Body: {
      roomId?: string;
      broadcastSessionId?: string;
      participantId?: string;
    };
  }>(
    '/internal/conference-tv/verify-connection',
    async (request, reply) => {
      reply.header('Cache-Control', 'no-store');

      try {
        const secretFile =
          process.env.CONFERENCE_TV_BACKEND_SECRET_FILE;

        if (!secretFile) {
          return reply.code(503).send({
            status: 'error',
            authorized: false
          });
        }

        const expected =
          (await readFile(secretFile, 'utf8')).trim();

        const supplied =
          request.headers['x-conference-tv-secret'];

        if (
          typeof supplied !== 'string' ||
          !secretsMatch(supplied, expected)
        ) {
          return reply.code(401).send({
            status: 'error',
            authorized: false
          });
        }

        const {
          roomId,
          broadcastSessionId,
          participantId
        } = request.body ?? {};

        if (
          typeof roomId !== 'string' ||
          typeof broadcastSessionId !== 'string' ||
          typeof participantId !== 'string' ||
          !UUID.test(roomId) ||
          !UUID.test(broadcastSessionId) ||
          !UUID.test(participantId)
        ) {
          return reply.code(400).send({
            status: 'error',
            authorized: false
          });
        }

        const session = await db.query(
          `SELECT 1
           FROM public.broadcast_sessions bs
           JOIN public.broadcast_requests br
             ON br.id = bs.request_id
           JOIN public.broadcast_authorizations ba
             ON ba.request_id = br.id
           JOIN public.conference_rooms cr
             ON cr.programme_id = br.programme_id
           WHERE bs.id = $1
             AND cr.id = $2
             AND cr.status = 'open'
             AND br.status = 'approved'
             AND ba.revoked_at IS NULL
             AND ba.notes = 'conference-room:' || cr.id::text
             AND bs.ended_at IS NULL
           LIMIT 1`,
          [broadcastSessionId, roomId]
        );

        if (session.rows.length !== 1) {
          return reply.code(403).send({
            status: 'error',
            authorized: false
          });
        }

        const consent = await hasParticipantTvConsent(
          participantId,
          roomId,
          broadcastSessionId
        );

        if (!consent) {
          return reply.code(403).send({
            status: 'error',
            authorized: false
          });
        }

        return reply.code(200).send({
          status: 'success',
          authorized: true,
          roomId,
          broadcastSessionId,
          participantId
        });
      } catch (error) {
        request.log.error(
          { error },
          'Conference TV connection verification failed'
        );

        return reply.code(503).send({
          status: 'error',
          authorized: false
        });
      }
    }
  );
}
