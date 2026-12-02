import { db } from '../../shared/database';

export class ProgrammePermissionError extends Error {
  constructor() {
    super('Approved moderator permission required');
    this.name = 'ProgrammePermissionError';
  }
}

export async function requireApprovedModerator(
  userId: string
): Promise<string> {
  if (
    typeof userId !== 'string' ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(userId)
  ) {
    throw new ProgrammePermissionError();
  }

  const result = await db.query<{ user_id: string }>(
    `SELECT pr.user_id
     FROM public.platform_roles AS pr
     JOIN public.users AS u
       ON u.id = pr.user_id
     WHERE pr.user_id = $1
       AND pr.role = 'approved_moderator'
       AND pr.revoked_at IS NULL
       AND u.status = 'active'
       AND u.email_verified_at IS NOT NULL
     LIMIT 1`,
    [userId]
  );

  const moderator = result.rows[0];

  if (!moderator) {
    throw new ProgrammePermissionError();
  }

  return moderator.user_id;
}
