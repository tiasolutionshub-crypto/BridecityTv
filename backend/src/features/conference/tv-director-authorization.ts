/**
 * Bride City Connect V2
 * Programme Director authorization.
 *
 * Development only.
 */

import { db } from '../../shared/database';

export class TvDirectorPermissionError extends Error {
  constructor() {
    super('TV Director permission required');
    this.name = 'TvDirectorPermissionError';
  }
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function requireTvDirector(
  userId: string
): Promise<string> {
  if (
    typeof userId !== 'string' ||
    !UUID_PATTERN.test(userId)
  ) {
    throw new TvDirectorPermissionError();
  }

  const result = await db.query<{ user_id: string }>(
    `SELECT pr.user_id
     FROM public.platform_roles AS pr
     JOIN public.users AS u
       ON u.id = pr.user_id
     WHERE pr.user_id = $1
       AND pr.role = 'tv_director'
       AND pr.revoked_at IS NULL
       AND u.status = 'active'
       AND u.email_verified_at IS NOT NULL
     LIMIT 1`,
    [userId]
  );

  const director = result.rows[0];

  if (!director) {
    throw new TvDirectorPermissionError();
  }

  return director.user_id;
}
