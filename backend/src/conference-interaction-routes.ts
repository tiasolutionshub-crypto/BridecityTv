import type { FastifyInstance, FastifyReply } from 'fastify';
import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';

import { db } from './database';
import { SESSION_COOKIE_NAME } from './session-cookie';
import { validateSession } from './session-service';
import {
  requireApprovedModerator,
  ProgrammePermissionError
} from './programme-authorization';
import { withConferenceDatabaseContext } from './conference-db-context';

type RoomParams = { roomId: string };
type InteractionParams = RoomParams & { interactionId: string };
type InteractionAction = 'open' | 'close' | 'publish' | 'cancel';
type CreateBody = {
  kind?: 'vote' | 'judging';
  responseMode?: 'single_choice' | 'multiple_choice' | 'score';
  anonymityMode?: 'named' | 'anonymous';
  title?: string;
  instructions?: string;
  choices?: string[];
  criteria?: Array<{
    id: string;
    title: string;
    minimum: number;
    maximum: number;
    weight: number;
  }>;
  resultVisibility?: 'hidden' | 'after_close' | 'after_publish' | 'public';
};
type EligibilityBody = { admissionIds?: string[] };
type ResponseBody = { choiceIds?: string[]; scores?: Array<{ criterionId: string; value: number }> };

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function failureResponse(
  reply: FastifyReply,
  error: unknown,
  fallback: string
) {
  if (error instanceof ProgrammePermissionError) {
    return reply.code(403).send({ status: 'error', message: error.message });
  }
  if (
    error instanceof Error &&
    typeof (error as Error & { statusCode?: number }).statusCode === 'number'
  ) {
    const statusCode = (error as Error & { statusCode: number }).statusCode;
    return reply.code(statusCode).send({ status: 'error', message: error.message });
  }
  return reply.code(503).send({ status: 'error', message: fallback });
}

async function withIdentity<T>(
  identity: { admissionId: string | null; userId: string | null },
  operation: (client: PoolClient) => Promise<T>
): Promise<T> {
  const client = await db.connect();
  try {
    return await withConferenceDatabaseContext(client, identity, () => operation(client));
  } finally {
    client.release();
  }
}

function isInteractionAction(action: string): action is InteractionAction {
  return action === 'open' ||
    action === 'close' ||
    action === 'publish' ||
    action === 'cancel';
}

async function admittedIdentity(
  roomId: string,
  userId: string
): Promise<{ admissionId: string | null; userId: string }> {
  const admission = await db.query<{ id: string }>(
    `SELECT id
     FROM public.conference_admissions
     WHERE room_id = $1 AND user_id = $2 AND status = 'admitted'
     ORDER BY id
     LIMIT 1`,
    [roomId, userId]
  );
  return { admissionId: admission.rows[0]?.id ?? null, userId };
}

async function schemaReady(): Promise<boolean> {
  const result = await db.query<{ ready: boolean }>(
    `SELECT to_regclass('public.conference_interactions') IS NOT NULL
       AND to_regclass('public.conference_interaction_responses') IS NOT NULL AS ready`
  );
  return result.rows[0]?.ready === true;
}

async function sessionAndModerator(
  cookies: Record<string, string | undefined>
) {
  const session = await validateSession(cookies[SESSION_COOKIE_NAME]);
  if (!session) return null;
  await requireApprovedModerator(session.user.id);
  return session;
}

export function registerConferenceInteractionRoutes(app: FastifyInstance): void {
  app.get<{ Params: RoomParams }>(
    '/api/v1/conferences/:roomId/interactions',
    async (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      if (!UUID_PATTERN.test(request.params.roomId)) {
        return reply.code(400).send({ status: 'error', message: 'Invalid conference room' });
      }
      if (!(await schemaReady())) {
        return reply.code(503).send({
          status: 'error',
          message: 'Conference interactions require database activation'
        });
      }
      const session = await validateSession(request.cookies[SESSION_COOKIE_NAME]);
      if (!session) {
        return reply.code(401).send({ status: 'error', message: 'Authentication required' });
      }
      try {
        const identity = await admittedIdentity(request.params.roomId, session.user.id);
        const result = await withIdentity(
          identity,
          client => client.query(
            `SELECT id::text, interaction_kind AS kind, response_mode AS "responseMode",
                    anonymity_mode AS "anonymityMode", result_visibility AS "resultVisibility",
                    status, title, instructions, choices, criteria, opens_at AS "opensAt",
                    closes_at AS "closesAt", published_at AS "publishedAt"
             FROM public.conference_interactions
             WHERE room_id = $1
             ORDER BY created_at DESC
             LIMIT 100`,
            [request.params.roomId]
          )
        );
        return reply.code(200).send({ status: 'success', interactions: result.rows });
      } catch (error) {
        request.log.error(error, 'Conference interactions listing failed');
        return failureResponse(reply, error, 'Conference interactions temporarily unavailable');
      }
    }
  );

  app.post<{ Params: RoomParams; Body: CreateBody }>(
    '/api/v1/conferences/:roomId/interactions',
    {
      onRequest: app.csrfProtection,
      config: { rateLimit: { max: 20, timeWindow: '15 minutes' } }
    },
    async (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      try {
        const session = await sessionAndModerator(request.cookies);
        if (!session) {
          return reply.code(401).send({ status: 'error', message: 'Authentication required' });
        }
        if (!(await schemaReady())) {
          return reply.code(503).send({ status: 'error', message: 'Conference interactions require database activation' });
        }
        const body = request.body;
        if (
          !UUID_PATTERN.test(request.params.roomId) ||
          (body.kind !== 'vote' && body.kind !== 'judging') ||
          typeof body.title !== 'string' ||
          body.title.trim().length < 1 ||
          body.title.length > 200
        ) {
          return reply.code(400).send({ status: 'error', message: 'Invalid interaction request' });
        }
        const title = body.title.trim();
        if (
          body.kind === 'vote' &&
          (body.responseMode !== 'single_choice' && body.responseMode !== 'multiple_choice')
        ) {
          return reply.code(400).send({ status: 'error', message: 'Invalid vote response mode' });
        }
        if (body.kind === 'vote') {
          if (
            !Array.isArray(body.choices) ||
            body.choices.length < 2 ||
            body.choices.some(choice => typeof choice !== 'string' || choice.trim().length < 1)
          ) {
            return reply.code(400).send({ status: 'error', message: 'A vote requires at least two choices' });
          }
        }
        if (
          body.kind === 'judging' &&
          (
            body.responseMode !== 'score' ||
            !Array.isArray(body.criteria) ||
            body.criteria.length < 1 ||
            body.criteria.some(criteria =>
              typeof criteria.id !== 'string' ||
              typeof criteria.title !== 'string' ||
              !Number.isFinite(criteria.minimum) ||
              !Number.isFinite(criteria.maximum) ||
              criteria.maximum < criteria.minimum ||
              !Number.isFinite(criteria.weight) ||
              criteria.weight < 0
            )
          )
        ) {
          return reply.code(400).send({ status: 'error', message: 'Invalid judging criteria' });
        }

        const id = randomUUID();
        const result = await withIdentity(
          { admissionId: null, userId: session.user.id },
          client => client.query(
            `INSERT INTO public.conference_interactions (
               id, room_id, created_by_user_id, interaction_kind, response_mode,
               anonymity_mode, result_visibility, title, instructions, choices, criteria
             )
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11::jsonb)
             RETURNING id::text, interaction_kind AS kind, status, title`,
            [
              id,
              request.params.roomId,
              session.user.id,
              body.kind,
              body.responseMode,
              body.anonymityMode === 'anonymous' ? 'anonymous' : 'named',
              body.resultVisibility ?? 'hidden',
              title,
              typeof body.instructions === 'string' ? body.instructions : null,
              body.kind === 'vote' ? JSON.stringify(body.choices) : null,
              body.kind === 'judging' ? JSON.stringify(body.criteria) : null
            ]
          )
        );
        return reply.code(201).send({ status: 'success', interaction: result.rows[0] });
      } catch (error) {
        request.log.error(error, 'Conference interaction creation failed');
        return failureResponse(reply, error, 'Conference interaction creation temporarily unavailable');
      }
    }
  );

  app.post<{ Params: InteractionParams; Body: EligibilityBody }>(
    '/api/v1/conferences/:roomId/interactions/:interactionId/eligibility',
    {
      onRequest: app.csrfProtection,
      config: { rateLimit: { max: 20, timeWindow: '15 minutes' } }
    },
    async (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      try {
        const session = await sessionAndModerator(request.cookies);
        if (!session) {
          return reply.code(401).send({ status: 'error', message: 'Authentication required' });
        }
        if (!(await schemaReady())) {
          return reply.code(503).send({ status: 'error', message: 'Conference interactions require database activation' });
        }
        const ids = request.body?.admissionIds;
        if (
          !Array.isArray(ids) ||
          ids.length < 1 ||
          ids.length > 500 ||
          ids.some(id => typeof id !== 'string' || !UUID_PATTERN.test(id))
        ) {
          return reply.code(400).send({ status: 'error', message: 'Invalid eligible admission list' });
        }
        const uniqueIds = [...new Set(ids)];
        await withIdentity(
          { admissionId: null, userId: session.user.id },
          async client => {
            await client.query(
              `UPDATE public.conference_interaction_eligibility
               SET revoked_at = now()
               WHERE interaction_id = $1
                 AND revoked_at IS NULL
                 AND EXISTS (
                   SELECT 1 FROM public.conference_interactions i
                   WHERE i.id = $1 AND i.room_id = $2
                 )`,
              [request.params.interactionId, request.params.roomId]
            );
            const inserted = await client.query(
              `INSERT INTO public.conference_interaction_eligibility (
                 id, interaction_id, admission_id, granted_by_user_id
               )
               SELECT gen_random_uuid(), $1, eligible.admission_id, $3
               FROM unnest($2::uuid[]) AS eligible(admission_id)
               ON CONFLICT (interaction_id, admission_id) WHERE revoked_at IS NULL
               DO UPDATE SET revoked_at = NULL`,
              [request.params.interactionId, uniqueIds, session.user.id]
            );
            if (inserted.rowCount !== uniqueIds.length) {
              throw Object.assign(new Error('Eligibility assignment was incomplete'), {
                statusCode: 409
              });
            }
          }
        );
        return reply.code(200).send({ status: 'success', eligibilityCount: uniqueIds.length });
      } catch (error) {
        request.log.error(error, 'Conference interaction eligibility failed');
        return failureResponse(reply, error, 'Eligible participant assignment temporarily unavailable');
      }
    }
  );

  app.post<{ Params: InteractionParams & { action: string } }>(
    '/api/v1/conferences/:roomId/interactions/:interactionId/:action',
    {
      onRequest: app.csrfProtection,
      config: { rateLimit: { max: 30, timeWindow: '15 minutes' } }
    },
    async (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      const action = request.params.action;
      if (!isInteractionAction(action)) {
        return reply.code(400).send({ status: 'error', message: 'Invalid interaction action' });
      }
      try {
        const session = await sessionAndModerator(request.cookies);
        if (!session) {
          return reply.code(401).send({ status: 'error', message: 'Authentication required' });
        }
        if (!(await schemaReady())) {
          return reply.code(503).send({ status: 'error', message: 'Conference interactions require database activation' });
        }
        const nextStatus =
          action === 'open' ? 'open'
          : action === 'close' ? 'closed'
          : action === 'publish' ? 'published'
          : 'cancelled';
        const result = await withIdentity(
          { admissionId: null, userId: session.user.id },
          client => client.query(
            `UPDATE public.conference_interactions
             SET status = $1,
                 opens_at = CASE WHEN $1 = 'open' THEN COALESCE(opens_at, now()) ELSE opens_at END,
                 closes_at = CASE WHEN $1 = 'closed' THEN now() ELSE closes_at END,
                 published_at = CASE WHEN $1 = 'published' THEN now() ELSE published_at END,
                 updated_at = now()
             WHERE id = $2 AND room_id = $3
             RETURNING id::text, status`,
            [nextStatus, request.params.interactionId, request.params.roomId]
          )
        );
        if (!result.rows[0]) {
          return reply.code(404).send({ status: 'error', message: 'Interaction not found' });
        }
        return reply.code(200).send({ status: 'success', interaction: result.rows[0] });
      } catch (error) {
        request.log.error(error, 'Conference interaction lifecycle action failed');
        return failureResponse(reply, error, 'Interaction lifecycle action temporarily unavailable');
      }
    }
  );

  app.post<{ Params: InteractionParams; Body: ResponseBody }>(
    '/api/v1/conferences/:roomId/interactions/:interactionId/responses',
    {
      onRequest: app.csrfProtection,
      config: { rateLimit: { max: 30, timeWindow: '15 minutes' } }
    },
    async (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      try {
        const session = await validateSession(request.cookies[SESSION_COOKIE_NAME]);
        if (!session) {
          return reply.code(401).send({ status: 'error', message: 'Authentication required' });
        }
        if (!(await schemaReady())) {
          return reply.code(503).send({ status: 'error', message: 'Conference interactions require database activation' });
        }
        const admission = await db.query<{ id: string }>(
          `SELECT id FROM public.conference_admissions
           WHERE room_id = $1 AND user_id = $2 AND status = 'admitted'
           ORDER BY id
           LIMIT 1`,
          [request.params.roomId, session.user.id]
        );
        if (!admission.rows[0]) {
          return reply.code(403).send({ status: 'error', message: 'Admitted participant required' });
        }
        const admittedId = admission.rows[0].id;
        const client = await db.connect();
        try {
          await client.query('BEGIN');
          await client.query(
            `SELECT set_config('bcc.conference_admission_id', $1, true),
                    set_config('bcc.conference_user_id', $2, true)`,
            [admittedId, session.user.id]
          );
          const eligible = await client.query<{
            id: string;
            kind: string;
            responseMode: string;
            status: string;
            choices: unknown;
            criteria: unknown;
          }>(
            `SELECT i.id::text, i.interaction_kind AS kind,
                    i.response_mode AS "responseMode", i.status,
                    i.choices, i.criteria
             FROM public.conference_interactions i
             JOIN public.conference_interaction_eligibility e
               ON e.interaction_id = i.id
             WHERE i.id = $1 AND i.room_id = $2
               AND i.status = 'open'
               AND e.admission_id = $3
               AND e.revoked_at IS NULL
               AND e.consumed_at IS NULL
             FOR UPDATE OF i, e
             LIMIT 1`,
            [request.params.interactionId, request.params.roomId, admittedId]
          );
          const exercise = eligible.rows[0];
          if (!exercise) {
            await client.query('ROLLBACK');
            return reply.code(403).send({ status: 'error', message: 'Eligible open interaction required' });
          }
          if (exercise.kind === 'vote') {
            const choices = request.body?.choiceIds;
            if (!Array.isArray(choices) || choices.length < 1 || new Set(choices).size !== choices.length) {
              await client.query('ROLLBACK');
              return reply.code(400).send({ status: 'error', message: 'Invalid vote choices' });
            }
            if (exercise.responseMode === 'single_choice' && choices.length !== 1) {
              await client.query('ROLLBACK');
              return reply.code(400).send({ status: 'error', message: 'Exactly one vote choice is required' });
            }
          }
          if (exercise.kind === 'judging') {
            if (!Array.isArray(request.body?.scores) || request.body.scores.length < 1) {
              await client.query('ROLLBACK');
              return reply.code(400).send({ status: 'error', message: 'Judging scores are required' });
            }
          }
          const responseId = randomUUID();
          const inserted = await client.query(
            `INSERT INTO public.conference_interaction_responses (
               id, interaction_id, eligibility_id, admission_id, choice_ids, scores
             )
             SELECT $1, i.id, e.id, $2, $3::jsonb, $4::jsonb
             FROM public.conference_interactions i
             JOIN public.conference_interaction_eligibility e
               ON e.interaction_id = i.id
             WHERE i.id = $5 AND e.admission_id = $2
               AND i.room_id = $6 AND i.status = 'open'
               AND e.revoked_at IS NULL AND e.consumed_at IS NULL`,
            [
              responseId,
              admittedId,
              exercise.kind === 'vote' ? JSON.stringify(request.body?.choiceIds ?? []) : null,
              exercise.kind === 'judging' ? JSON.stringify(request.body?.scores ?? []) : null,
              request.params.interactionId,
              request.params.roomId
            ]
          );
          if (inserted.rowCount !== 1) {
            throw Object.assign(new Error('Interaction eligibility changed before submission'), {
              statusCode: 409
            });
          }
          const consumed = await client.query(
            `UPDATE public.conference_interaction_eligibility
             SET consumed_at = now(), consumed_response_id = $1
             WHERE interaction_id = $2 AND admission_id = $3
               AND revoked_at IS NULL
               AND consumed_response_id = $1`,
            [responseId, request.params.interactionId, admittedId]
          );
          if (consumed.rowCount !== 1) {
            throw Object.assign(new Error('Interaction response state changed unexpectedly'), {
              statusCode: 409
            });
          }
          await client.query('COMMIT');
          return reply.code(201).send({ status: 'success', responseId });
        } catch (error) {
          await client.query('ROLLBACK');
          throw error;
        } finally {
          client.release();
        }
      } catch (error) {
        request.log.error(error, 'Conference interaction response failed');
        return failureResponse(reply, error, 'Interaction response temporarily unavailable');
      }
    }
  );
}
