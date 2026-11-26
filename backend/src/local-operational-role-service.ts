import type { PoolClient } from 'pg';

import { recordAdministrativeAudit } from './admin-audit-service';
import { db } from './database';

export type OperationalRole =
  | 'approved_moderator'
  | 'tv_director';

export class LocalOperationalRoleError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string
  ) {
    super(message);
    this.name = 'LocalOperationalRoleError';
  }
}

export async function activateLocalOperationalRole(
  ownerEmail: string,
  role: OperationalRole
): Promise<{
  status: 'success';
  userId: string;
  email: string;
  role: OperationalRole;
  changed: boolean;
}> {
  if (
    role !== 'approved_moderator' &&
    role !== 'tv_director'
  ) {
    throw new LocalOperationalRoleError(
      400,
      'Only approved_moderator and tv_director may be activated locally'
    );
  }

  const normalizedEmail = ownerEmail.trim().toLowerCase();

  if (
    normalizedEmail.length === 0 ||
    normalizedEmail.length > 254
  ) {
    throw new LocalOperationalRoleError(
      400,
      'A valid owner email is required'
    );
  }

  let client: PoolClient | null = null;

  try {
    client = await db.connect();
    await client.query('BEGIN');
    await client.query(
      'LOCK TABLE public.platform_roles IN SHARE ROW EXCLUSIVE MODE'
    );

    const ownerResult = await client.query<{
      id: string;
      email: string;
      status: string;
      email_verified_at: Date | null;
    }>(
      `SELECT id, email, status, email_verified_at
       FROM public.users
       WHERE lower(email) = $1
       FOR UPDATE`,
      [normalizedEmail]
    );

    const owner = ownerResult.rows[0];

    if (!owner) {
      throw new LocalOperationalRoleError(
        404,
        'Owner account not found'
      );
    }

    if (
      owner.status !== 'active' ||
      owner.email_verified_at === null
    ) {
      throw new LocalOperationalRoleError(
        409,
        'Owner account must be active and email verified'
      );
    }

    const superAdminResult = await client.query<{ role: string }>(
      `SELECT pr.role
       FROM public.platform_roles pr
       WHERE pr.user_id = $1
         AND pr.role = 'super_admin'
         AND pr.revoked_at IS NULL
       LIMIT 1`,
      [owner.id]
    );

    if (superAdminResult.rows.length !== 1) {
      throw new LocalOperationalRoleError(
        403,
        'The target account must be the active Super Administrator'
      );
    }

    const insertResult = await client.query<{
      id: string;
    }>(
      `INSERT INTO public.platform_roles
         (user_id, role, approved_by)
       VALUES ($1, $2, $1)
       ON CONFLICT (user_id, role)
         WHERE revoked_at IS NULL
       DO NOTHING
       RETURNING id`,
      [owner.id, role]
    );

    const changed = insertResult.rows.length === 1;

    await recordAdministrativeAudit(client, {
      actorId: owner.id,
      action: 'admin.role.approved',
      resourceType: 'user',
      resourceId: owner.id,
      details: {
        role,
        previousState: changed ? 'not_assigned' : 'already_assigned',
        newState: 'assigned',
        initializationMethod: 'owner-authorized-local-operational-role'
      }
    });

    await client.query('COMMIT');

    return {
      status: 'success',
      userId: owner.id,
      email: owner.email,
      role,
      changed
    };
  } catch (error) {
    if (client) {
      await client.query('ROLLBACK');
    }

    if (error instanceof LocalOperationalRoleError) {
      throw error;
    }

    throw new LocalOperationalRoleError(
      503,
      'Local operational role activation is temporarily unavailable'
    );
  } finally {
    client?.release();
  }
}
