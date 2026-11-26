import type { PoolClient } from 'pg';
import { createHmac, timingSafeEqual } from 'node:crypto';

import { db } from './database';

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const GUEST_IDENTITY_COOKIE_NAME = 'bcc_guest_identity';
const GUEST_IDENTITY_SECRET_ENV = 'BCC_GUEST_IDENTITY_SECRET';

export function requireGuestIdentityCookieSecret(): string {
  const secret = process.env[GUEST_IDENTITY_SECRET_ENV];

  if (!secret || Buffer.byteLength(secret, 'utf8') < 32) {
    throw new Error(
      `${GUEST_IDENTITY_SECRET_ENV} must contain at least 32 bytes`
    );
  }

  return secret;
}

export function signGuestIdentityCookie(
  guestIdentityId: string,
  secret: string
): string {
  if (!UUID_PATTERN.test(guestIdentityId)) {
    throw new Error('Invalid guest identity');
  }

  const signature = createHmac('sha256', secret)
    .update(guestIdentityId, 'utf8')
    .digest('base64url');

  return `${guestIdentityId}.${signature}`;
}

export function verifyGuestIdentityCookie(
  cookieValue: unknown,
  secret: string
): string | undefined {
  if (typeof cookieValue !== 'string') {
    return undefined;
  }

  const match = cookieValue.match(
    /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.([A-Za-z0-9_-]{43})$/i
  );
  if (!match) {
    return undefined;
  }

  const guestIdentityId = match[1]!;
  const suppliedSignature = Buffer.from(match[2]!, 'base64url');
  const expectedSignature = createHmac('sha256', secret)
    .update(guestIdentityId, 'utf8')
    .digest();

  if (
    suppliedSignature.length !== expectedSignature.length ||
    !timingSafeEqual(suppliedSignature, expectedSignature)
  ) {
    return undefined;
  }

  return guestIdentityId;
}

export function readGuestIdentityCookie(
  cookieValue: unknown
): string | undefined {
  if (typeof cookieValue !== 'string') {
    return undefined;
  }

  if (!/^[0-9a-f-]{36}\.[A-Za-z0-9_-]{43}$/i.test(cookieValue)) {
    return undefined;
  }

  return verifyGuestIdentityCookie(
    cookieValue,
    requireGuestIdentityCookieSecret()
  );
}

export class ConferenceGuestAdmissionError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string
  ) {
    super(message);
    this.name = 'ConferenceGuestAdmissionError';
  }
}

export interface ConferenceGuestAdmission {
  guestIdentityId: string;
  displayName: string;
  expiresAt: Date;
  admission: {
    id: string;
    status: string;
  };
}

export async function requestGuestConferenceAdmission(
  roomId: string,
  displayNameInput: unknown,
  existingGuestIdentityId?: string
): Promise<ConferenceGuestAdmission> {
  if (
    typeof displayNameInput !== 'string' ||
    displayNameInput.trim().length < 2 ||
    displayNameInput.trim().length > 100 ||
    /[\u0000-\u001f\u007f]/.test(displayNameInput)
  ) {
    throw new ConferenceGuestAdmissionError(
      400,
      'Guest display name must contain 2 to 100 printable characters'
    );
  }
  if (!UUID_PATTERN.test(roomId)) {
    throw new ConferenceGuestAdmissionError(
      400,
      'Invalid conference room'
    );
  }

  const displayName = displayNameInput.trim();
  const client = await db.connect();
  let transactionOpen = false;

  try {
    await client.query('BEGIN');
    transactionOpen = true;

    const roomResult = await client.query<{
      programme_id: string;
      visibility: string;
      access_policy: string;
      admission_policy: string;
      capacity: number | null;
      room_status: string;
      session_status: string;
      starts_at: Date;
      ends_at: Date;
    }>(
      `SELECT
         p.id AS programme_id,
         p.visibility,
         p.access_policy,
         p.admission_policy,
         p.capacity,
         cr.status AS room_status,
         ps.status AS session_status,
         ps.starts_at,
         ps.ends_at
       FROM public.conference_rooms AS cr
       JOIN public.programmes AS p
         ON p.id = cr.programme_id
       JOIN public.programme_sessions AS ps
         ON ps.id = cr.programme_session_id
        AND ps.programme_id = p.id
       WHERE cr.id = $1
         AND p.status = 'published'
       FOR UPDATE OF p, cr, ps`,
      [roomId]
    );
    const room = roomResult.rows[0];

    if (!room) {
      throw new ConferenceGuestAdmissionError(
        404,
        'Conference unavailable'
      );
    }
    if (
      room.visibility !== 'public' ||
      room.access_policy !== 'open_guest'
    ) {
      throw new ConferenceGuestAdmissionError(
        403,
        'Anonymous guest access is not available for this programme'
      );
    }

    const now = Date.now();
    const startsAt = new Date(room.starts_at).getTime();
    const endsAt = new Date(room.ends_at).getTime();
    const isLive =
      room.room_status === 'open' &&
      room.session_status === 'live' &&
      startsAt <= now &&
      endsAt > now;
    const isRegistrationWindow =
      room.room_status === 'closed' &&
      room.session_status === 'scheduled' &&
      startsAt > now &&
      endsAt > now;

    if (!isLive && !isRegistrationWindow) {
      throw new ConferenceGuestAdmissionError(
        409,
        'Guest admission is available before the scheduled start or while the conference is live'
      );
    }
    if (
      room.admission_policy !== 'automatic' &&
      room.admission_policy !== 'waiting_room'
    ) {
      throw new ConferenceGuestAdmissionError(
        409,
        'Unsupported admission policy'
      );
    }

    let guestIdentity: {
      id: string;
      expires_at: Date;
    } | undefined;

    if (
      existingGuestIdentityId &&
      UUID_PATTERN.test(existingGuestIdentityId)
    ) {
      const identityResult = await client.query<{
        id: string;
        expires_at: Date;
      }>(
        `SELECT id, expires_at
         FROM public.guest_identities
         WHERE id = $1
           AND expires_at > NOW()
         FOR UPDATE`,
        [existingGuestIdentityId]
      );
      guestIdentity = identityResult.rows[0];
    }

    let admission: { id: string; status: string } | undefined;
    if (guestIdentity) {
      const existingAdmission = await client.query<{
        id: string;
        status: string;
      }>(
        `SELECT id, status
         FROM public.conference_admissions
         WHERE room_id = $1
           AND guest_identity_id = $2
         ORDER BY id
         FOR UPDATE`,
        [roomId, guestIdentity.id]
      );

      const existing = existingAdmission.rows[0];
      if (existing) {
        admission = existing;
        if (
          existing.status !== 'waiting' &&
          existing.status !== 'admitted'
        ) {
          throw new ConferenceGuestAdmissionError(
            409,
            'A previous guest admission decision requires moderator review'
          );
        }
      }
    }

    if (!admission && room.capacity !== null) {
      const activeAdmissions = await client.query<{
        count: string;
      }>(
        `SELECT COUNT(*)::text AS count
         FROM public.conference_admissions
         WHERE room_id = $1
           AND role <> 'moderator'
           AND status IN ('waiting', 'admitted')`,
        [roomId]
      );
      if (
        BigInt(activeAdmissions.rows[0]?.count ?? '0') >=
        BigInt(room.capacity)
      ) {
        throw new ConferenceGuestAdmissionError(
          409,
          'Programme registration is full'
        );
      }
    }

    const expiresAt = new Date(room.ends_at);
    if (guestIdentity) {
      const updatedIdentity = await client.query<{
        id: string;
        expires_at: Date;
      }>(
        `UPDATE public.guest_identities
         SET display_name = $2,
             expires_at = GREATEST(expires_at, $3)
         WHERE id = $1
         RETURNING id, expires_at`,
        [guestIdentity.id, displayName, expiresAt]
      );
      guestIdentity = updatedIdentity.rows[0];
    } else {
      const createdIdentity = await client.query<{
        id: string;
        expires_at: Date;
      }>(
        `INSERT INTO public.guest_identities (
           display_name,
           expires_at
         )
         VALUES ($1, $2)
         RETURNING id, expires_at`,
        [displayName, expiresAt]
      );
      guestIdentity = createdIdentity.rows[0];
    }

    if (!guestIdentity) {
      throw new Error('Guest identity creation failed');
    }

    if (!admission) {
      const initialStatus =
        room.admission_policy === 'automatic'
          ? 'admitted'
          : 'waiting';
      const createdAdmission = await client.query<{
        id: string;
        status: string;
      }>(
        `INSERT INTO public.conference_admissions (
           room_id,
           guest_identity_id,
           display_name,
           role,
           status,
           decided_at
         )
         VALUES (
           $1,
           $2,
           $3,
           'participant',
           $4,
           CASE WHEN $4 = 'admitted' THEN NOW() ELSE NULL END
         )
         RETURNING id, status`,
        [roomId, guestIdentity.id, displayName, initialStatus]
      );
      admission = createdAdmission.rows[0];
    } else if (
      room.admission_policy === 'automatic' &&
      admission.status === 'waiting'
    ) {
      const updatedAdmission = await client.query<{
        id: string;
        status: string;
      }>(
        `UPDATE public.conference_admissions
         SET status = 'admitted',
             decided_at = NOW()
         WHERE id = $1
         RETURNING id, status`,
        [admission.id]
      );
      admission = updatedAdmission.rows[0];
    }

    if (!admission) {
      throw new Error('Guest admission creation failed');
    }

    if (admission.status === 'admitted') {
      await client.query(
        `INSERT INTO public.conference_media_permissions (
           admission_id,
           can_publish_audio,
           can_publish_video,
           can_share_screen,
           can_send_data
         )
         VALUES ($1, true, true, false, true)
         ON CONFLICT (admission_id) DO NOTHING`,
        [admission.id]
      );
    }

    await client.query('COMMIT');
    transactionOpen = false;
    return {
      guestIdentityId: guestIdentity.id,
      displayName,
      expiresAt: guestIdentity.expires_at,
      admission
    };
  } catch (error) {
    if (transactionOpen) {
      try {
        await client.query('ROLLBACK');
      } catch (rollbackError) {
        throw new AggregateError(
          [error, rollbackError],
          'Guest admission and rollback both failed'
        );
      }
    }
    throw error;
  } finally {
    client.release();
  }
}
