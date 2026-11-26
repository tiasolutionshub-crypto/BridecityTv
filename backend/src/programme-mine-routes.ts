import type { FastifyInstance } from 'fastify';
import type { PoolClient } from 'pg';

import { db } from './database';
import { SESSION_COOKIE_NAME } from './session-cookie';
import { validateSession } from './session-service';
import {
  ProgrammePermissionError,
  requireApprovedModerator
} from './programme-authorization';

const maximumPage = 100000;
const maximumPageSize = 100;
const supportedProgrammeStatuses = [
  'draft',
  'published',
  'completed',
  'cancelled',
  'suspended'
] as const;

type ProgrammeStatusCount = {
  status: string;
  count: string;
  upcoming_count: string;
  in_progress_count: string;
  completed_count: string;
};

function parsePageValue(
  value: unknown,
  fallback: number,
  maximum: number
): number | null {
  if (value === undefined) return fallback;
  if (
    typeof value !== 'string' ||
    !/^[0-9]+$/.test(value)
  ) {
    return null;
  }

  const parsed = Number(value);
  return (
    Number.isSafeInteger(parsed) &&
    parsed >= 1 &&
    parsed <= maximum
  ) ? parsed : null;
}

export function registerProgrammeMineRoute(
  app: FastifyInstance
): void {
  app.get(
    '/api/v1/programmes/mine',
    {
      config: {
        rateLimit: {
          max: 60,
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
        request.log.error(
          'Moderator programme listing session validation failed'
        );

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

      let moderatorId: string;

      try {
        moderatorId = await requireApprovedModerator(
          session.user.id
        );
      } catch (error) {
        if (error instanceof ProgrammePermissionError) {
          return reply.code(403).send({
            status: 'error',
            message: 'Approved moderator permission required'
          });
        }

        request.log.error(
          error,
          'Moderator programme listing authorization failed'
        );

        return reply.code(503).send({
          status: 'error',
          message: 'Programme authorization temporarily unavailable'
        });
      }

      const query = request.query as {
        search?: unknown;
        status?: unknown;
        schedule?: unknown;
        page?: unknown;
        limit?: unknown;
      };

      const searchValue = query.search ?? '';
      if (
        typeof searchValue !== 'string' ||
        searchValue.trim().length > 100
      ) {
        return reply.code(400).send({
          status: 'error',
          message: 'Search must contain no more than 100 characters'
        });
      }
      const search = searchValue.trim();

      let status: string | null = null;
      if (query.status !== undefined && query.status !== '') {
        if (
          typeof query.status !== 'string' ||
          query.status.length > 50 ||
          query.status.trim() !== query.status
        ) {
          return reply.code(400).send({
            status: 'error',
            message: 'Invalid programme status filter'
          });
        }
        status = query.status;
        if (
          !supportedProgrammeStatuses.includes(
            status as typeof supportedProgrammeStatuses[number]
          )
        ) {
          return reply.code(400).send({
            status: 'error',
            message: 'Unsupported programme status filter'
          });
        }
      }

      let schedule: string | null = null;
      if (query.schedule !== undefined && query.schedule !== '') {
        if (
          query.schedule !== 'upcoming' &&
          query.schedule !== 'in-progress' &&
          query.schedule !== 'completed'
        ) {
          return reply.code(400).send({
            status: 'error',
            message: 'Invalid schedule filter'
          });
        }
        schedule = query.schedule;
      }

      const page = parsePageValue(
        query.page,
        1,
        maximumPage
      );
      const limit = parsePageValue(
        query.limit,
        50,
        maximumPageSize
      );

      if (page === null || limit === null) {
        return reply.code(400).send({
          status: 'error',
          message: 'Page must be between 1 and 100000 and limit between 1 and 100'
        });
      }

      const offset = (page - 1) * limit;

      let client: PoolClient | undefined;
      let transactionOpen = false;

      try {
        client = await db.connect();
        await client.query(
          'BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY'
        );
        transactionOpen = true;

        const statusSummary = await client.query<ProgrammeStatusCount>(
          `SELECT
             status,
             COUNT(*)::text AS count,
             COUNT(*) FILTER (
               WHERE starts_at > NOW()
             )::text AS upcoming_count,
             COUNT(*) FILTER (
               WHERE starts_at <= NOW()
                 AND ends_at >= NOW()
             )::text AS in_progress_count,
             COUNT(*) FILTER (
               WHERE ends_at < NOW()
             )::text AS completed_count
           FROM public.programmes
           WHERE moderator_id = $1
           GROUP BY status
           ORDER BY status`,
          [moderatorId]
        );

        const unsupportedStatus = statusSummary.rows.find(
          row => !supportedProgrammeStatuses.includes(
            row.status as typeof supportedProgrammeStatuses[number]
          )
        );
        if (unsupportedStatus) {
          throw new Error('Stored programme status is not in the supported status set');
        }

        const statusCounts = new Map(
          statusSummary.rows.map(row => [row.status, row.count])
        );
        const completeStatusCounts = supportedProgrammeStatuses.map(
          supportedStatus => ({
            status: supportedStatus,
            count: statusCounts.get(supportedStatus) ?? '0'
          })
        );

        const counts = statusSummary.rows.reduce(
          (totals, row) => ({
            total: totals.total + BigInt(row.count),
            upcoming: totals.upcoming + BigInt(row.upcoming_count),
            inProgress: totals.inProgress + BigInt(row.in_progress_count),
            completed: totals.completed + BigInt(row.completed_count)
          }),
          {
            total: 0n,
            upcoming: 0n,
            inProgress: 0n,
            completed: 0n
          }
        );

        const filters = `
          WHERE p.moderator_id = $1
            AND (
              $2::text = ''
              OR strpos(lower(COALESCE(p.title, '')), lower($2)) > 0
              OR strpos(lower(COALESCE(p.description, '')), lower($2)) > 0
              OR strpos(lower(COALESCE(p.category, '')), lower($2)) > 0
            )
            AND ($3::text IS NULL OR p.status = $3)
            AND (
              $4::text IS NULL
              OR ($4 = 'upcoming' AND p.starts_at > NOW())
              OR (
                $4 = 'in-progress'
                AND p.starts_at <= NOW()
                AND p.ends_at >= NOW()
              )
              OR ($4 = 'completed' AND p.ends_at < NOW())
            )`;
        const filterValues = [
          moderatorId,
          search,
          status,
          schedule
        ];

        const filteredCount = await client.query<{
          total_count: string;
        }>(
          `SELECT COUNT(*)::text AS total_count
           FROM public.programmes AS p
           ${filters}`,
          filterValues
        );

        const totalCount =
          filteredCount.rows[0]?.total_count ?? '0';

        const programmes = await client.query(
          `SELECT
             p.id,
             p.title,
             p.description,
             p.category,
             p.starts_at AS "startsAt",
             p.ends_at AS "endsAt",
             p.timezone,
             p.capacity,
             p.visibility,
             p.access_policy AS "accessPolicy",
             p.admission_policy AS "admissionPolicy",
             p.status,
             COALESCE(session_data.sessions, '[]'::json)
               AS sessions
           FROM public.programmes AS p
           LEFT JOIN LATERAL (
             SELECT json_agg(
               json_build_object(
                 'id', ps.id,
                 'startsAt', ps.starts_at,
                 'endsAt', ps.ends_at,
                 'status', ps.status,
                 'conferenceRooms',
                   COALESCE(
                     (
                       SELECT json_agg(
                         json_build_object(
                           'id', cr.id,
                           'status', cr.status,
                           'openedAt', cr.opened_at,
                           'endedAt', cr.ended_at
                         )
                         ORDER BY cr.id
                       )
                       FROM public.conference_rooms AS cr
                       WHERE cr.programme_session_id = ps.id
                     ),
                     '[]'::json
                   )
               )
               ORDER BY ps.starts_at, ps.id
             ) AS sessions
             FROM public.programme_sessions AS ps
             WHERE ps.programme_id = p.id
           ) AS session_data ON TRUE
           ${filters}
           ORDER BY p.starts_at ASC, p.id ASC
           LIMIT $5 OFFSET $6`,
          [...filterValues, limit, offset]
        );

        const hasMore =
          BigInt(totalCount) > BigInt(offset + limit);

        await client.query('COMMIT');
        transactionOpen = false;

        return reply.send({
          status: 'success',
          programmes: programmes.rows,
          counts: {
            total: counts.total.toString(),
            byStatus: completeStatusCounts,
            schedule: {
              upcoming: counts.upcoming.toString(),
              inProgress: counts.inProgress.toString(),
              completed: counts.completed.toString()
            }
          },
          pagination: {
            page,
            limit,
            totalCount,
            hasMore
          }
        });
      } catch (error) {
        if (client && transactionOpen) {
          try {
            await client.query('ROLLBACK');
          } catch (rollbackError) {
            request.log.error(
              rollbackError,
              'Moderator programme listing rollback failed'
            );
          }
        }

        request.log.error(
          error,
          'Moderator-owned programme listing failed'
        );

        return reply.code(503).send({
          status: 'error',
          message: 'Moderator programme listing temporarily unavailable'
        });
      } finally {
        client?.release();
      }
    }
  );
}
