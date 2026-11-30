import { recordAdministrativeAudit } from './admin-audit-service';
import { db } from './database';

export type ManagedRole =
  | 'admin'
  | 'approved_moderator'
  | 'tv_director';

export class AdminRoleError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string
  ) {
    super(message);
    this.name = 'AdminRoleError';
  }
}

export async function changePlatformRole(
  actorId: string,
  targetId: string,
  role: ManagedRole,
  action: 'approve' | 'revoke'
) {
  const uuidPattern =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

  if (
    !uuidPattern.test(actorId) ||
    !uuidPattern.test(targetId)
  ) {
    throw new AdminRoleError(400, 'Invalid user identifier');
  }

  if (
    !['admin', 'approved_moderator', 'tv_director']
      .includes(role)
  ) {
    throw new AdminRoleError(400, 'Invalid managed role');
  }

  if (action !== 'approve' && action !== 'revoke') {
    throw new AdminRoleError(400, 'Invalid role action');
  }

  if (actorId === targetId) {
    throw new AdminRoleError(
      403,
      'Self-directed role changes are not permitted'
    );
  }

  const client = await db.connect();

  try {
    await client.query('BEGIN');

    // Serialize administrative role changes.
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

    if (
      !isSuperAdmin &&
      !(isAdmin && role === 'approved_moderator')
    ) {
      throw new AdminRoleError(
        403,
        'Insufficient administrative permission'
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
      targetRoles.includes('admin')
    ) {
      throw new AdminRoleError(
        403,
        'Administrator accounts are protected'
      );
    }

    if (action === 'approve') {
      if (
        user.status !== 'active' ||
        !user.email_verified_at
      ) {
        throw new AdminRoleError(
          409,
          'User must be active and email verified'
        );
      }

      const result = await client.query(
        `INSERT INTO public.platform_roles
           (user_id, role, approved_by)
         VALUES ($1, $2, $3)
         ON CONFLICT (user_id, role)
           WHERE revoked_at IS NULL
         DO NOTHING
         RETURNING id, user_id, role, approved_at`,
        [targetId, role, actorId]
      );

      let applicationResolved = false;

      if (result.rowCount === 1) {
        await recordAdministrativeAudit(client, {
          actorId,
          action: 'admin.role.approved',
          resourceType: 'user',
          resourceId: targetId,
          details: {
            role,
            previousState: 'not_assigned',
            newState: 'assigned',
            roleRecordId: result.rows[0].id
          }
        });

        if (role === 'approved_moderator') {
          const pendingApplication =
            await client.query<{ id: string }>(
              `SELECT id
               FROM public.moderator_applications
               WHERE applicant_id = $1
                 AND status = 'pending'
               FOR UPDATE`,
              [targetId]
            );
          const application = pendingApplication.rows[0];

          if (application) {
            const decisionNote =
              'Approved via direct moderator role assignment.';
            const applicationResult = await client.query(
              `UPDATE public.moderator_applications
               SET status = 'approved',
                   reviewed_by = $2,
                   reviewed_at = NOW(),
                   decision_note = $3
               WHERE id = $1
                 AND status = 'pending'
               RETURNING id`,
              [application.id, actorId, decisionNote]
            );

            if (applicationResult.rowCount !== 1) {
              throw new AdminRoleError(
                409,
                'Moderator application changed before it could be approved'
              );
            }

            await recordAdministrativeAudit(client, {
              actorId,
              action: 'admin.moderator.approved',
              resourceType: 'moderator_application',
              resourceId: application.id,
              details: {
                applicantId: targetId,
                decisionNote,
                decisionSource: 'direct_role_assignment',
                roleRecordId: result.rows[0].id
              }
            });
            applicationResolved = true;
          }
        }
      }

      await client.query('COMMIT');

      return {
        action,
        role,
        userId: targetId,
        changed: result.rowCount === 1,
        applicationResolved
      };
    }

    const result = await client.query(
      `UPDATE public.platform_roles
       SET revoked_at = NOW()
       WHERE user_id = $1
         AND role = $2
         AND revoked_at IS NULL
       RETURNING id`,
      [targetId, role]
    );

    if (result.rowCount === 1) {
      await recordAdministrativeAudit(client, {
        actorId,
        action: 'admin.role.revoked',
        resourceType: 'user',
        resourceId: targetId,
        details: {
          role,
          previousState: 'assigned',
          newState: 'revoked',
          roleRecordId: result.rows[0].id
        }
      });
    }

    await client.query('COMMIT');

    return {
      action,
      role,
      userId: targetId,
      changed: result.rowCount === 1,
      applicationResolved: false
    };

  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
