import type { FastifyInstance } from 'fastify';
import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';

import { db } from './database';
import { SESSION_COOKIE_NAME } from './session-cookie';
import { validateSession } from './session-service';
import {
  transitionConferenceCall,
  ConferenceCallSessionError
} from './conference-call-session-service';
import type { ConferenceDatabaseIdentity } from './conference-db-context';

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type CallParams = { roomId: string; callId?: string };
type InitiateBody = { calleeAdmissionId?: string; mediaMode?: 'audio' | 'video' };
type CallAction = 'accept' | 'reject' | 'cancel' | 'end';
type ActionBody = { action?: CallAction };
type CallStatus = 'ringing' | 'accepted' | 'rejected' | 'ended' | 'expired' | 'cancelled';

async function schemaReady(): Promise<boolean> {
  const result = await db.query<{ ready: boolean }>(
    `SELECT to_regclass('public.conference_call_sessions') IS NOT NULL AS ready`
  );
  return result.rows[0]?.ready === true;
}

async function setIdentity(
  client: PoolClient,
  identity: ConferenceDatabaseIdentity
): Promise<void> {
  await client.query(
    `SELECT set_config('bcc.conference_admission_id', $1, true),
            set_config('bcc.conference_user_id', $2, true)`,
    [identity.admissionId ?? '', identity.userId ?? '']
  );
}

function isCallAction(action: string): action is CallAction {
  return action === 'accept' ||
    action === 'reject' ||
    action === 'cancel' ||
    action === 'end';
}

function isHttpError(error: unknown): error is Error & { statusCode: number } {
  return error instanceof Error &&
    typeof (error as Error & { statusCode?: number }).statusCode === 'number';
}

export function registerConferenceCallRoutes(app: FastifyInstance): void {
  app.post<{ Params: CallParams; Body: InitiateBody }>(
    '/api/v1/conferences/:roomId/calls',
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
          return reply.code(503).send({ status: 'error', message: 'Call sessions require database activation' });
        }
        const calleeAdmissionId = request.body?.calleeAdmissionId;
        if (
          !UUID_PATTERN.test(request.params.roomId) ||
          typeof calleeAdmissionId !== 'string' ||
          !UUID_PATTERN.test(calleeAdmissionId) ||
          (request.body.mediaMode !== 'audio' && request.body.mediaMode !== 'video')
        ) {
          return reply.code(400).send({ status: 'error', message: 'Invalid call initiation' });
        }

        const client = await db.connect();
        const callId = randomUUID();
        const expiresAt = new Date(Date.now() + 60_000);
        try {
          await client.query('BEGIN');
          await setIdentity(client, { admissionId: null, userId: session.user.id });

          const participants = await client.query<{ id: string; user_id: string }>(
            `SELECT id, user_id
             FROM public.conference_admissions
             WHERE room_id = $1 AND status = 'admitted'
               AND (user_id = $2 OR id = $3)
             ORDER BY user_id, id
             FOR UPDATE`,
            [request.params.roomId, session.user.id, calleeAdmissionId]
          );
          const caller = participants.rows.find(row => row.user_id === session.user.id);
          const callee = participants.rows.find(row => row.id === calleeAdmissionId);
          if (!caller || !callee || !callee.user_id || caller.user_id === callee.user_id) {
            await client.query('ROLLBACK');
            return reply.code(403).send({ status: 'error', message: 'Both distinct call participants must be admitted' });
          }

          const canonicalUsers = [caller.user_id, callee.user_id].sort();
          for (const userId of canonicalUsers) {
            await client.query(
              `SELECT pg_advisory_xact_lock(hashtextextended('conference-call:' || $1, 0))`,
              [userId]
            );
          }

          await setIdentity(client, { admissionId: caller.id, userId: session.user.id });
          const active = await client.query<{ id: string }>(
            `SELECT id
             FROM public.conference_call_sessions
             WHERE status IN ('ringing', 'accepted')
               AND (caller_user_id = ANY($1::uuid[]) OR callee_user_id = ANY($1::uuid[]))
             LIMIT 1`,
            [canonicalUsers]
          );
          if (active.rows[0]) {
            await client.query('ROLLBACK');
            return reply.code(409).send({ status: 'error', message: 'A call is already active for a participant' });
          }

          await client.query(
            `INSERT INTO public.conference_call_sessions (
               id, room_id, caller_admission_id, callee_admission_id,
               caller_user_id, callee_user_id, media_mode, status, expires_at
             )
             VALUES ($1,$2,$3,$4,$5,$6,$7,'ringing',$8)`,
            [
              callId, request.params.roomId, caller.id, callee.id,
              caller.user_id, callee.user_id, request.body.mediaMode, expiresAt
            ]
          );
          await client.query('COMMIT');
        } catch (error) {
          await client.query('ROLLBACK');
          throw error;
        } finally {
          client.release();
        }
        return reply.code(201).send({
          status: 'success',
          call: { id: callId, status: 'ringing', expiresAt: expiresAt.toISOString() }
        });
      } catch (error) {
        request.log.error(error, 'Conference call initiation failed');
        if (isHttpError(error)) {
          return reply.code(error.statusCode).send({ status: 'error', message: error.message });
        }
        return reply.code(503).send({ status: 'error', message: 'Call initiation temporarily unavailable' });
      }
    }
  );

  app.post<{ Params: { roomId: string; callId: string; action: string }; Body: ActionBody }>(
    '/api/v1/conferences/:roomId/calls/:callId/:action',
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
          return reply.code(503).send({ status: 'error', message: 'Call sessions require database activation' });
        }
        const action = request.params.action;
        if (
          !UUID_PATTERN.test(request.params.roomId) ||
          !UUID_PATTERN.test(request.params.callId) ||
          !isCallAction(action)
        ) {
          return reply.code(400).send({ status: 'error', message: 'Invalid call action' });
        }

        const client = await db.connect();
        let transitionedStatus: CallStatus;
        try {
          await client.query('BEGIN');
          await setIdentity(client, { admissionId: null, userId: session.user.id });
          const locked = await client.query<{
            id: string;
            caller_admission_id: string;
            callee_admission_id: string;
            caller_user_id: string;
            callee_user_id: string;
            status: CallStatus;
            expires_at: Date;
          }>(
            `SELECT id, caller_admission_id, callee_admission_id,
                    caller_user_id, callee_user_id, status, expires_at
             FROM public.conference_call_sessions
             WHERE id = $1 AND room_id = $2
             FOR UPDATE`,
            [request.params.callId, request.params.roomId]
          );
          const call = locked.rows[0];
          if (!call) {
            await client.query('ROLLBACK');
            return reply.code(404).send({ status: 'error', message: 'Call not found' });
          }
          if (session.user.id !== call.caller_user_id && session.user.id !== call.callee_user_id) {
            await client.query('ROLLBACK');
            return reply.code(403).send({ status: 'error', message: 'Call participant required' });
          }

          const actor = await client.query<{ id: string }>(
            `SELECT id
             FROM public.conference_admissions
             WHERE room_id = $1 AND user_id = $2 AND status = 'admitted'
               AND id IN ($3, $4)
             ORDER BY id
             LIMIT 1
             FOR UPDATE`,
            [
              request.params.roomId,
              session.user.id,
              call.caller_admission_id,
              call.callee_admission_id
            ]
          );
          const actorId = actor.rows[0]?.id;
          if (!actorId) {
            await client.query('ROLLBACK');
            return reply.code(403).send({ status: 'error', message: 'Admitted call participant required' });
          }
          await setIdentity(client, { admissionId: actorId, userId: session.user.id });
          const transitioned = transitionConferenceCall(
            {
              id: call.id,
              callerId: call.caller_admission_id,
              calleeId: call.callee_admission_id,
              status: call.status,
              expiresAt: call.expires_at.getTime()
            },
            action,
            actorId
          );
          const updated = await client.query<{ status: CallStatus }>(
            `SELECT public.bcc_transition_conference_call($1,$2,$3) AS status`,
            [request.params.callId, request.params.roomId, transitioned.status]
          );
          if (!updated.rows[0]) {
            await client.query('ROLLBACK');
            return reply.code(409).send({ status: 'error', message: 'Call changed concurrently; reload and retry' });
          }
          transitionedStatus = updated.rows[0].status;
          await client.query('COMMIT');
        } catch (error) {
          await client.query('ROLLBACK');
          throw error;
        } finally {
          client.release();
        }
        return reply.code(200).send({
          status: 'success',
          call: { id: request.params.callId, status: transitionedStatus }
        });
      } catch (error) {
        if (error instanceof ConferenceCallSessionError) {
          return reply.code(409).send({ status: 'error', message: error.message });
        }
        request.log.error(error, 'Conference call action failed');
        return reply.code(503).send({ status: 'error', message: 'Call action temporarily unavailable' });
      }
    }
  );
}
