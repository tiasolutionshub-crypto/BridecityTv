import { db } from '../../shared/database';
import {
  revokeConferenceTvAdmission
} from './conference-tv-revocation-client';
import { requireTvDirector } from './tv-director-authorization';
import { hasPersistentTvConsent } from './conference-tv-persistent-consent';

type BroadcastSessionRow = {
  id: string;
  request_id: string;
  director_id: string;
};

export class ConferenceBroadcastSessionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConferenceBroadcastSessionError';
  }
}

export async function startConferenceBroadcastSession(
  moderatorId: string,
  directorId: string,
  roomId: string
): Promise<string> {
  await requireTvDirector(directorId);

  const authorized = await hasPersistentTvConsent(
    moderatorId,
    roomId
  );

  if (!authorized) {
    throw new ConferenceBroadcastSessionError(
      'Conference television authorization required'
    );
  }

  const client = await db.connect();

  try {
    await client.query('BEGIN');

    await client.query(
      'SELECT pg_advisory_xact_lock(hashtext($1))',
      [`conference-tv-session:${roomId}`]
    );

    const authorization = await client.query<{
      request_id: string;
    }>(
      `SELECT br.id AS request_id
       FROM public.broadcast_requests br
       JOIN public.broadcast_authorizations ba
         ON ba.request_id = br.id
       JOIN public.conference_rooms cr
         ON cr.programme_id = br.programme_id
       WHERE cr.id = $1
         AND cr.status = 'open'
         AND br.requested_by = $2
         AND br.status = 'approved'
         AND ba.authorized_by = $2
         AND ba.revoked_at IS NULL
         AND ba.notes = $3
       ORDER BY br.created_at DESC
       LIMIT 1`,
      [
        roomId,
        moderatorId,
        `conference-room:${roomId}`
      ]
    );

    const requestId = authorization.rows[0]?.request_id;

    if (!requestId) {
      throw new ConferenceBroadcastSessionError(
        'Active conference TV authorization not found'
      );
    }

    const existing = await client.query<BroadcastSessionRow>(
      `SELECT bs.id, bs.request_id, bs.director_id
       FROM public.broadcast_sessions bs
       JOIN public.broadcast_requests br
         ON br.id = bs.request_id
       JOIN public.broadcast_authorizations ba
         ON ba.request_id = br.id
       WHERE ba.notes = $1
         AND bs.ended_at IS NULL
       ORDER BY bs.started_at DESC
       FOR UPDATE OF bs`,
      [`conference-room:${roomId}`]
    );

    if (existing.rows.length > 1) {
      throw new ConferenceBroadcastSessionError(
        'Multiple active broadcast sessions require reconciliation'
      );
    }

    if (existing.rows.length === 1) {
      const session = existing.rows[0];

      if (!session) {
        throw new ConferenceBroadcastSessionError(
          'Active broadcast session record unavailable'
        );
      }

      if (
        session.request_id !== requestId ||
        session.director_id !== directorId
      ) {
        throw new ConferenceBroadcastSessionError(
          'Active broadcast session identity mismatch'
        );
      }

      await client.query('COMMIT');
      return session.id;
    }

    const created = await client.query<{ id: string }>(
      `INSERT INTO public.broadcast_sessions
         (request_id, director_id)
       SELECT $1, u.id
       FROM public.users u
       WHERE u.id = $2
       RETURNING id`,
      [requestId, directorId]
    );

    const sessionId = created.rows[0]?.id;

    if (!sessionId) {
      throw new ConferenceBroadcastSessionError(
        'Valid TV Director identity required'
      );
    }

    await client.query('COMMIT');

    return sessionId;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function endConferenceBroadcastSession(
  roomId: string
): Promise<number> {
  const client = await db.connect();
  let committed = false;

  try {
    await client.query('BEGIN');

    await client.query(
      'SELECT pg_advisory_xact_lock(hashtext($1))',
      [`conference-tv-session:${roomId}`]
    );

    const result = await client.query<{ id: string }>(
      `UPDATE public.broadcast_sessions bs
       SET ended_at = NOW()
       FROM public.broadcast_requests br
       JOIN public.broadcast_authorizations ba
         ON ba.request_id = br.id
       WHERE bs.request_id = br.id
         AND ba.notes = $1
         AND bs.ended_at IS NULL
       RETURNING bs.id`,
      [`conference-room:${roomId}`]
    );

    await client.query('COMMIT');
    committed = true;

    for (const session of result.rows) {
      await revokeConferenceTvAdmission({
        roomId,
        broadcastSessionId: session.id
      });
    }

    return result.rowCount ?? 0;
  } catch (error) {
    if (!committed) {
      await client.query('ROLLBACK');
    }
    throw error;
  } finally {
    client.release();
  }
}
