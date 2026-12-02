import { db } from '../../shared/database';
import {
  requireConferenceTvEligibility
} from './conference-tv-authorization';

type AuthorizationRecord = {
  request_id: string;
  authorization_id: string;
};

export async function grantPersistentTvConsent(
  moderatorId: string,
  roomId: string
): Promise<void> {
  const eligibility =
    await requireConferenceTvEligibility(moderatorId, roomId);

  const client = await db.connect();

  try {
    await client.query('BEGIN');

    const existing = await client.query<AuthorizationRecord>(
      `SELECT
         br.id AS request_id,
         ba.id AS authorization_id
       FROM public.broadcast_requests br
       JOIN public.broadcast_authorizations ba
         ON ba.request_id = br.id
       WHERE br.programme_id = $1
         AND br.requested_by = $2
         AND ba.revoked_at IS NULL
         AND ba.notes = $3
       FOR UPDATE OF br, ba`,
      [
        eligibility.programmeId,
        moderatorId,
        `conference-room:${roomId}`
      ]
    );

    if (existing.rows.length > 0) {
      await client.query('COMMIT');
      return;
    }

    const request = await client.query<{ id: string }>(
      `INSERT INTO public.broadcast_requests
         (programme_id, requested_by, status,
          decided_by, decided_at)
       VALUES ($1, $2, 'approved', $2, NOW())
       RETURNING id`,
      [eligibility.programmeId, moderatorId]
    );

    const createdRequest = request.rows[0];

    if (!createdRequest) {
      throw new Error('Broadcast request creation returned no ID');
    }

    await client.query(
      `INSERT INTO public.broadcast_authorizations
         (request_id, authorized_by, notes)
       VALUES ($1, $2, $3)`,
      [
        createdRequest.id,
        moderatorId,
        `conference-room:${roomId}`
      ]
    );

    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function revokePersistentTvConsent(
  moderatorId: string,
  roomId: string
): Promise<boolean> {
  const result = await db.query(
    `UPDATE public.broadcast_authorizations ba
     SET revoked_at = NOW()
     FROM public.broadcast_requests br
     WHERE ba.request_id = br.id
       AND br.requested_by = $1
       AND ba.authorized_by = $1
       AND ba.notes = $2
       AND ba.revoked_at IS NULL`,
    [moderatorId, `conference-room:${roomId}`]
  );

  return (result.rowCount ?? 0) > 0;
}

export async function hasPersistentTvConsent(
  moderatorId: string,
  roomId: string
): Promise<boolean> {
  await requireConferenceTvEligibility(moderatorId, roomId);

  const result = await db.query(
    `SELECT 1
     FROM public.broadcast_requests br
     JOIN public.broadcast_authorizations ba
       ON ba.request_id = br.id
     WHERE br.requested_by = $1
       AND ba.authorized_by = $1
       AND br.status = 'approved'
       AND ba.revoked_at IS NULL
       AND ba.notes = $2
     LIMIT 1`,
    [moderatorId, `conference-room:${roomId}`]
  );

  return result.rows.length > 0;
}
