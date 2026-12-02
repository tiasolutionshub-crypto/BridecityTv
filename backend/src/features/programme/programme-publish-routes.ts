import type { FastifyInstance } from 'fastify';
import { db } from '../../shared/database';
import { SESSION_COOKIE_NAME } from '../auth/session-cookie';
import { validateSession } from '../auth/session-service';

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function registerProgrammePublicationRoute(
  app: FastifyInstance
): void {
  app.post<{ Params: { programmeId: string } }>(
    '/api/v1/programmes/:programmeId/publish',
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

      const programmeId = request.params.programmeId;

      if (!UUID_PATTERN.test(programmeId)) {
        return reply.code(400).send({
          status: 'error',
          message: 'Invalid programme ID'
        });
      }

      const client = await db.connect();

      try {
        await client.query('BEGIN');

        const permission = await client.query(
          `SELECT u.id
           FROM public.users AS u
           JOIN public.platform_roles AS pr
             ON pr.user_id = u.id
           WHERE u.id = $1
             AND u.status = 'active'
             AND u.email_verified_at IS NOT NULL
             AND pr.role = 'approved_moderator'
             AND pr.revoked_at IS NULL
           FOR UPDATE OF u, pr`,
          [session.user.id]
        );

        if (permission.rowCount !== 1) {
          await client.query('ROLLBACK');
          return reply.code(403).send({
            status: 'error',
            message: 'Approved moderator permission required'
          });
        }

        const existing = await client.query<{
          id: string;
          moderator_id: string;
          status: string;
          ends_at: Date;
        }>(
          `SELECT id, moderator_id, status, ends_at
           FROM public.programmes
           WHERE id = $1
           FOR UPDATE`,
          [programmeId]
        );

        const programme = existing.rows[0];

        if (!programme) {
          await client.query('ROLLBACK');
          return reply.code(404).send({
            status: 'error',
            message: 'Programme not found'
          });
        }

        if (programme.moderator_id !== session.user.id) {
          await client.query('ROLLBACK');
          return reply.code(403).send({
            status: 'error',
            message: 'Programme publication permission denied'
          });
        }

        if (programme.status !== 'draft') {
          await client.query('ROLLBACK');
          return reply.code(409).send({
            status: 'error',
            message: 'Only draft programmes can be published'
          });
        }

        if (new Date(programme.ends_at).getTime() <= Date.now()) {
          await client.query('ROLLBACK');
          return reply.code(409).send({
            status: 'error',
            message: 'Programme end time must be in the future'
          });
        }

        const updated = await client.query<{
          id: string;
          status: string;
          audit_count: string;
        }>(
          `WITH previous AS (
             SELECT to_jsonb(p) AS snapshot
             FROM public.programmes AS p
             WHERE p.id = $1
           ),
           changed AS (
             UPDATE public.programmes
             SET status = 'published',
                 updated_at = NOW()
             WHERE id = $1
               AND moderator_id = $2
               AND status = 'draft'
               AND ends_at > NOW()
             RETURNING *
           ),
           audited AS (
             INSERT INTO public.programme_change_events (
               programme_id,
               actor_id,
               action,
               before_state,
               after_state
             )
             SELECT
               changed.id,
               $2,
               'published',
               previous.snapshot,
               to_jsonb(changed.*)
             FROM changed
             CROSS JOIN previous
             RETURNING id
           )
           SELECT changed.id,
                  changed.status,
                  (SELECT count(*) FROM audited)::text AS audit_count
           FROM changed`,
          [programmeId, session.user.id]
        );

        const result = updated.rows[0];

        if (!result || result.audit_count !== '1') {
          throw new Error('Publication or audit creation failed');
        }

        const sessionCreated = await client.query<{ id: string }>(
          `INSERT INTO public.programme_sessions (
             programme_id, starts_at, ends_at, status
           )
           SELECT id, starts_at, ends_at, 'scheduled'
           FROM public.programmes
           WHERE id = $1
           RETURNING id`,
          [programmeId]
        );

        const sessionId = sessionCreated.rows[0]?.id;

        if (!sessionId) {
          throw new Error('Conference session creation failed');
        }

        const roomCreated = await client.query(
          `INSERT INTO public.conference_rooms (
             programme_id,
             programme_session_id,
             media_room_name,
             status
           )
           VALUES ($1, $2, $3, 'closed')
           RETURNING id`,
          [
            programmeId,
            sessionId,
            'bcc-v2-' + programmeId
          ]
        );

        if (roomCreated.rowCount !== 1) {
          throw new Error('Conference room creation failed');
        }

        await client.query('COMMIT');

        return reply.code(200).send({
          status: 'success',
          programme: {
            id: result.id,
            status: result.status
          }
        });
      } catch (error) {
        try {
          await client.query('ROLLBACK');
        } catch (rollbackError) {
          request.log.error(rollbackError, 'Publication rollback failed');
        }

        request.log.error(error, 'Programme publication failed');

        return reply.code(503).send({
          status: 'error',
          message: 'Programme publication temporarily unavailable'
        });
      } finally {
        client.release();
      }
    }
  );
}
