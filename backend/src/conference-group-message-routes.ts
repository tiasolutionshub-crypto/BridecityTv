import type { FastifyInstance } from 'fastify';
import { randomUUID } from 'node:crypto';

import { db } from './database';
import { SESSION_COOKIE_NAME } from './session-cookie';
import { validateSession } from './session-service';
import {
  GUEST_IDENTITY_COOKIE_NAME,
  readGuestIdentityCookie
} from './conference-guest-admission-service';
import {
  withConferenceDatabaseContext,
  type ConferenceDatabaseIdentity
} from './conference-db-context';

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type RoomParams = { roomId: string };
type MessageQuery = { afterCreatedAt?: string; afterId?: string };
type SendBody = { body?: string };

type Principal = ConferenceDatabaseIdentity & {
  displayName: string;
};

function communicationSchemaReady(): Promise<boolean> {
  return db.query<{ ready: boolean }>(
    `SELECT to_regclass('public.conference_group_messages') IS NOT NULL
       AND to_regprocedure('public.bcc_group_permission(uuid,text)') IS NOT NULL
       AS ready`
  ).then(result => result.rows[0]?.ready === true);
}

async function resolvePrincipal(
  roomId: string,
  sessionUserId: string | null,
  guestIdentityId: string | null
): Promise<Principal> {
  if (sessionUserId) {
    const admitted = await db.query<{ id: string; display_name: string }>(
      `SELECT ca.id, ca.display_name
       FROM public.conference_admissions ca
       WHERE ca.room_id = $1
         AND ca.status = 'admitted'
         AND ca.user_id = $2
       ORDER BY ca.id
       LIMIT 1`,
      [roomId, sessionUserId]
    );
    if (admitted.rows[0]) {
      return {
        admissionId: admitted.rows[0].id,
        userId: sessionUserId,
        displayName: admitted.rows[0].display_name
      };
    }

    const moderator = await db.query<{ id: string; display_name: string }>(
      `SELECT u.id, u.display_name
       FROM public.conference_rooms cr
       JOIN public.programmes p ON p.id = cr.programme_id
       JOIN public.users u ON u.id = p.moderator_id
       JOIN public.platform_roles pr ON pr.user_id = u.id
       WHERE cr.id = $1
         AND p.status = 'published'
         AND p.moderator_id = $2
         AND u.status = 'active'
         AND u.email_verified_at IS NOT NULL
         AND pr.role = 'approved_moderator'
         AND pr.revoked_at IS NULL
       ORDER BY u.id
       LIMIT 1`,
      [roomId, sessionUserId]
    );
    if (moderator.rows[0]) {
      return {
        admissionId: null,
        userId: moderator.rows[0].id,
        displayName: moderator.rows[0].display_name
      };
    }
  }

  if (guestIdentityId) {
    const guest = await db.query<{ id: string; display_name: string }>(
      `SELECT ca.id, ca.display_name
       FROM public.conference_admissions ca
       WHERE ca.room_id = $1
         AND ca.status = 'admitted'
         AND ca.guest_identity_id = $2
       ORDER BY ca.id
       LIMIT 1`,
      [roomId, guestIdentityId]
    );
    if (guest.rows[0]) {
      return {
        admissionId: guest.rows[0].id,
        userId: null,
        displayName: guest.rows[0].display_name
      };
    }
  }

  throw Object.assign(new Error('Admitted conference participation is required'), {
    statusCode: 403
  });
}

async function authenticate(
  request: {
    cookies: Record<string, string | undefined>;
  },
  roomId: string
): Promise<Principal> {
  const session = await validateSession(
    request.cookies[SESSION_COOKIE_NAME]
  );
  if (session) {
    return resolvePrincipal(roomId, session.user.id, null);
  }

  const guestIdentityId = readGuestIdentityCookie(
    request.cookies[GUEST_IDENTITY_COOKIE_NAME]
  );
  if (!guestIdentityId) {
    throw Object.assign(new Error('Conference authentication is required'), {
      statusCode: 401
    });
  }
  return resolvePrincipal(roomId, null, guestIdentityId);
}

function sendError(
  reply: {
    code: (statusCode: number) => {
      send: (body: { status: string; message: string }) => unknown;
    };
  },
  request: { log: { error: (error: unknown, message: string) => void } },
  error: unknown,
  operation: string
) {
  if (
    error instanceof Error &&
    typeof (error as Error & { statusCode?: number }).statusCode === 'number'
  ) {
    const statusCode = (error as Error & { statusCode: number }).statusCode;
    return reply.code(statusCode).send({
      status: 'error',
      message: error.message
    });
  }
  request.log.error(error, operation);
  return reply.code(503).send({
    status: 'error',
    message: 'Conference group messaging is temporarily unavailable'
  });
}

export function registerConferenceGroupMessageRoutes(app: FastifyInstance): void {
  app.get<{ Params: RoomParams; Querystring: MessageQuery }>(
    '/api/v1/conferences/:roomId/group-messages',
    {
      config: { rateLimit: { max: 120, timeWindow: '15 minutes' } }
    },
    async (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      try {
        if (!UUID_PATTERN.test(request.params.roomId)) {
          throw Object.assign(new Error('Invalid conference room'), {
            statusCode: 400
          });
        }
        if (!(await communicationSchemaReady())) {
          throw Object.assign(
            new Error('Public conference messaging is not database-activated'),
            { statusCode: 503 }
          );
        }

        const principal = await authenticate(request, request.params.roomId);
        const client = await db.connect();
        try {
          const messages = await withConferenceDatabaseContext(
            client,
            principal,
            async () => {
              const allowed = await client.query<{ allowed: boolean }>(
                `SELECT public.bcc_group_permission($1, 'can_read_group_messages') AS allowed`,
                [request.params.roomId]
              );
              if (allowed.rows[0]?.allowed !== true) {
                throw Object.assign(new Error('Group message read permission required'), {
                  statusCode: 403
                });
              }

              const values: unknown[] = [request.params.roomId];
              let cursor = '';
              if (request.query.afterCreatedAt && request.query.afterId) {
                if (
                  !Number.isFinite(Date.parse(request.query.afterCreatedAt)) ||
                  !UUID_PATTERN.test(request.query.afterId)
                ) {
                  throw Object.assign(new Error('Invalid message history cursor'), {
                    statusCode: 400
                  });
                }
                values.push(request.query.afterCreatedAt, request.query.afterId);
                cursor =
                  ` AND (m.created_at, m.id) > ` +
                  `($2::timestamptz, $3::uuid)`;
              }

              const result = await client.query<{
                id: string;
                body: string;
                createdAt: string;
                senderName: string;
              }>(
                `SELECT
                   m.id::text AS id,
                   m.body,
                   m.created_at::text AS "createdAt",
                   COALESCE(ca.display_name, u.display_name) AS "senderName"
                 FROM public.conference_group_messages m
                 LEFT JOIN public.conference_admissions ca
                   ON ca.id = m.sender_admission_id
                  AND ca.room_id = m.room_id
                 LEFT JOIN public.users u ON u.id = m.sender_user_id
                 WHERE m.room_id = $1
                   AND m.deleted_at IS NULL
                   AND m.expires_at > now()
                   ${cursor}
                 ORDER BY m.created_at ASC, m.id ASC
                 LIMIT 100`,
                values as string[]
              );

              return result.rows;
            }
          );
          return reply.code(200).send({ status: 'success', messages });
        } finally {
          client.release();
        }
      } catch (error) {
        return sendError(reply, request, error, 'Group message history failed');
      }
    }
  );

  app.post<{ Params: RoomParams; Body: SendBody }>(
    '/api/v1/conferences/:roomId/group-messages',
    {
      onRequest: app.csrfProtection,
      config: { rateLimit: { max: 60, timeWindow: '15 minutes' } }
    },
    async (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      try {
        if (!UUID_PATTERN.test(request.params.roomId)) {
          throw Object.assign(new Error('Invalid conference room'), {
            statusCode: 400
          });
        }
        const body = request.body?.body;
        if (
          typeof body !== 'string' ||
          body.trim().length < 1 ||
          body.length > 4000
        ) {
          throw Object.assign(
            new Error('Message must contain between 1 and 4000 characters'),
            { statusCode: 400 }
          );
        }
        if (!(await communicationSchemaReady())) {
          throw Object.assign(
            new Error('Public conference messaging is not database-activated'),
            { statusCode: 503 }
          );
        }

        const principal = await authenticate(request, request.params.roomId);
        const client = await db.connect();
        try {
          const message = await withConferenceDatabaseContext(
            client,
            principal,
            async () => {
              const allowed = await client.query<{ allowed: boolean }>(
                `SELECT public.bcc_group_permission($1, 'can_send_group_messages') AS allowed`,
                [request.params.roomId]
              );
              if (allowed.rows[0]?.allowed !== true) {
                throw Object.assign(new Error('Group message sending permission required'), {
                  statusCode: 403
                });
              }

              const result = await client.query<{
                id: string;
                body: string;
                createdAt: string;
                senderName: string;
              }>(
                `INSERT INTO public.conference_group_messages (
                   id, room_id, sender_admission_id, sender_user_id, body
                 )
                 VALUES ($1, $2, $3, $4, $5)
                 RETURNING
                   id::text AS id,
                   body,
                   created_at::text AS "createdAt",
                   $6::text AS "senderName"`,
                [
                  randomUUID(),
                  request.params.roomId,
                  principal.admissionId,
                  principal.admissionId ? null : principal.userId,
                  body.trim(),
                  principal.displayName
                ]
              );
              const inserted = result.rows[0];
              if (!inserted) throw new Error('Group message insert returned no row');
              return inserted;
            }
          );
          return reply.code(201).send({ status: 'success', message });
        } finally {
          client.release();
        }
      } catch (error) {
        return sendError(reply, request, error, 'Group message creation failed');
      }
    }
  );
}
