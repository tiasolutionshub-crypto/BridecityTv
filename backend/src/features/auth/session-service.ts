import { db } from '../../shared/database';
import { hashSessionToken } from './auth-security';

export interface AuthenticatedSession {
  sessionId: string;
  user: {
    id: string;
    email: string;
    displayName: string;
    status: string;
    roles: string[];
  };
  expiresAt: Date;
}

export async function validateSession(
  token: unknown
): Promise<AuthenticatedSession | null> {
  if (
    typeof token !== 'string' ||
    !/^[A-Za-z0-9_-]{43}$/.test(token)
  ) {
    return null;
  }

  const tokenHash = hashSessionToken(token);

  const result = await db.query<{
    session_id: string;
    user_id: string;
    email: string;
    display_name: string;
    status: string;
    expires_at: Date;
    roles: string[];
  }>(
    `SELECT
       s.id AS session_id,
       u.id AS user_id,
       u.email,
       u.display_name,
       u.status,
       s.expires_at,
       COALESCE(
         (
           SELECT array_agg(pr.role ORDER BY pr.role)
           FROM public.platform_roles AS pr
           WHERE pr.user_id = u.id
             AND pr.revoked_at IS NULL
         ),
         ARRAY[]::text[]
       ) AS roles
     FROM public.user_sessions AS s
     JOIN public.users AS u ON u.id = s.user_id
     WHERE s.token_hash = $1
       AND s.revoked_at IS NULL
       AND s.expires_at > NOW()
       AND u.status = 'active'
       AND u.email_verified_at IS NOT NULL
     LIMIT 1`,
    [tokenHash]
  );

  const session = result.rows[0];

  if (!session) {
    return null;
  }

  return {
    sessionId: session.session_id,
    user: {
      id: session.user_id,
      email: session.email,
      displayName: session.display_name,
      status: session.status,
      roles: session.roles
    },
    expiresAt: session.expires_at
  };
}

export async function revokeSession(
  token: unknown
): Promise<boolean> {
  if (
    typeof token !== 'string' ||
    !/^[A-Za-z0-9_-]{43}$/.test(token)
  ) {
    return false;
  }

  const tokenHash = hashSessionToken(token);

  const result = await db.query(
    `UPDATE public.user_sessions
     SET revoked_at = NOW()
     WHERE token_hash = $1
       AND revoked_at IS NULL
       AND expires_at > NOW()
     RETURNING id`,
    [tokenHash]
  );

  return result.rowCount === 1;
}
