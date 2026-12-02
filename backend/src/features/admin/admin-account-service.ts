import { db } from '../../shared/database';
import { AdminRoleError } from './admin-role-service';
import { recordAdministrativeAudit } from './admin-audit-service';

export async function changeAccountStatus(
  actorId: string,
  targetId: string,
  action: 'suspend' | 'reactivate',
  reason: string
) {
  const uuidPattern =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

  if (
    !uuidPattern.test(actorId) ||
    !uuidPattern.test(targetId)
  ) {
    throw new AdminRoleError(400, 'Invalid user identifier');
  }

  if (action !== 'suspend' && action !== 'reactivate') {
    throw new AdminRoleError(400, 'Invalid account action');
  }

  if (actorId === targetId) {
    throw new AdminRoleError(
      403,
      'Self-directed account changes are prohibited'
    );
  }

  if (
    typeof reason !== 'string' ||
    reason.trim().length < 5 ||
    reason.trim().length > 500
  ) {
    throw new AdminRoleError(
      400,
      'A reason of 5 to 500 characters is required'
    );
  }

  const client = await db.connect();

  try {
    await client.query('BEGIN');

    // Use the same lock as administrative role management.
    await client.query(
      'LOCK TABLE public.platform_roles IN SHARE ROW EXCLUSIVE MODE'
    );

    const actor = await client.query<{ role: string }>(
      `SELECT pr.role
       FROM public.platform_roles pr
       JOIN public.users u ON u.id = pr.user_id
       WHERE pr.user_id = $1
         AND pr.revoked_at IS NULL
         AND u.status = 'active'
         AND u.email_verified_at IS NOT NULL`,
      [actorId]
    );

    const actorRoles = actor.rows.map(row => row.role);

    const isSuperAdmin = actorRoles.includes('super_admin');
    const isAdmin = actorRoles.includes('admin');

    if (!isSuperAdmin && !isAdmin) {
      throw new AdminRoleError(
        403,
        'Administrative permission required'
      );
    }

    const target = await client.query<{
      id: string;
      status: string;
      email_verified_at: Date | null;
    }>(
      `SELECT id, status, email_verified_at
       FROM public.users
       WHERE id = $1
       FOR UPDATE`,
      [targetId]
    );

    const user = target.rows[0];

    if (!user) {
      throw new AdminRoleError(404, 'User not found');
    }

    const targetRoleResult =
      await client.query<{ role: string }>(
        `SELECT role
         FROM public.platform_roles
         WHERE user_id = $1
           AND revoked_at IS NULL`,
        [targetId]
      );

    const targetRoles =
      targetRoleResult.rows.map(row => row.role);

    if (targetRoles.includes('super_admin')) {
      throw new AdminRoleError(
        403,
        'Super Administrator accounts are protected'
      );
    }

    if (
      !isSuperAdmin &&
      (
        targetRoles.includes('admin') ||
        targetRoles.includes('tv_director')
      )
    ) {
      throw new AdminRoleError(
        403,
        'Privileged account is protected'
      );
    }

    const previousState = user.status;

    const newState =
      action === 'suspend' ? 'suspended' : 'active';

    if (previousState === newState) {
      await client.query('COMMIT');

      return {
        userId: targetId,
        previousState,
        newState,
        changed: false,
        revokedSessions: 0
      };
    }

    if (
      action === 'suspend' &&
      previousState !== 'active'
    ) {
      throw new AdminRoleError(
        409,
        'Only active accounts can be suspended'
      );
    }

    if (
      action === 'reactivate' &&
      (
        previousState !== 'suspended' ||
        !user.email_verified_at
      )
    ) {
      throw new AdminRoleError(
        409,
        'Only verified suspended accounts can be reactivated'
      );
    }

    await client.query(
      `UPDATE public.users
       SET status = $2,
           updated_at = NOW()
       WHERE id = $1`,
      [targetId, newState]
    );

    // Invalidate old sessions for both account transitions.
    const sessions = await client.query(
      `UPDATE public.user_sessions
       SET revoked_at = NOW()
       WHERE user_id = $1
         AND revoked_at IS NULL`,
      [targetId]
    );

    const revokedSessions = sessions.rowCount ?? 0;

    await recordAdministrativeAudit(client, {
      actorId,
      action:
        action === 'suspend'
          ? 'admin.user.suspended'
          : 'admin.user.reactivated',
      resourceType: 'user',
      resourceId: targetId,
      details: {
        previousState,
        newState,
        reason: reason.trim(),
        revokedSessions
      }
    });

    await client.query('COMMIT');

    return {
      userId: targetId,
      previousState,
      newState,
      changed: true,
      revokedSessions
    };

  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
