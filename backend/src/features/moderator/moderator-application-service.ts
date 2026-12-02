import { db } from '../../shared/database';
import { AdminRoleError } from '../admin/admin-role-service';
import { recordAdministrativeAudit } from '../admin/admin-audit-service';

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function submitModeratorApplication(
  userId: string,
  organization: string | null,
  motivation: string
) {
  if (!uuidPattern.test(userId)) {
    throw new AdminRoleError(400, 'Invalid user identifier');
  }

  if (
    typeof motivation !== 'string' ||
    motivation.trim().length < 20 ||
    motivation.trim().length > 2000
  ) {
    throw new AdminRoleError(
      400,
      'Motivation must contain 20 to 2000 characters'
    );
  }

  if (
    organization !== null &&
    (
      typeof organization !== 'string' ||
      organization.trim().length > 200
    )
  ) {
    throw new AdminRoleError(400, 'Invalid organization');
  }

  const client = await db.connect();

  try {
    await client.query('BEGIN');

    await client.query(
      'LOCK TABLE public.platform_roles IN SHARE ROW EXCLUSIVE MODE'
    );

    const user = await client.query(
      `SELECT id
       FROM public.users
       WHERE id = $1
         AND status = 'active'
         AND email_verified_at IS NOT NULL
       FOR UPDATE`,
      [userId]
    );

    if (user.rowCount !== 1) {
      throw new AdminRoleError(
        403,
        'Active verified account required'
      );
    }

    const existingRole = await client.query(
      `SELECT id
       FROM public.platform_roles
       WHERE user_id = $1
         AND role = 'approved_moderator'
         AND revoked_at IS NULL`,
      [userId]
    );

    if (existingRole.rowCount) {
      throw new AdminRoleError(
        409,
        'User is already an approved moderator'
      );
    }

    const result = await client.query(
      `INSERT INTO public.moderator_applications
         (applicant_id, organization, motivation)
       VALUES ($1, $2, $3)
       ON CONFLICT (applicant_id)
         WHERE status = 'pending'
       DO NOTHING
       RETURNING
         id,
         applicant_id,
         organization,
         motivation,
         status,
         created_at`,
      [
        userId,
        organization?.trim() || null,
        motivation.trim()
      ]
    );

    if (result.rowCount !== 1) {
      throw new AdminRoleError(
        409,
        'A pending moderator application already exists'
      );
    }

    await client.query('COMMIT');

    return result.rows[0];

  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function reviewModeratorApplication(
  actorId: string,
  applicationId: string,
  decision: 'approve' | 'reject',
  note: string
) {
  if (
    !uuidPattern.test(actorId) ||
    !uuidPattern.test(applicationId)
  ) {
    throw new AdminRoleError(400, 'Invalid identifier');
  }

  if (decision !== 'approve' && decision !== 'reject') {
    throw new AdminRoleError(400, 'Invalid decision');
  }

  if (
    typeof note !== 'string' ||
    note.trim().length < 5 ||
    note.trim().length > 500
  ) {
    throw new AdminRoleError(
      400,
      'Decision note must contain 5 to 500 characters'
    );
  }

  const client = await db.connect();

  try {
    await client.query('BEGIN');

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

    const roles = actor.rows.map(row => row.role);
    const isSuperAdmin = roles.includes('super_admin');

    if (!isSuperAdmin && !roles.includes('admin')) {
      throw new AdminRoleError(
        403,
        'Administrative permission required'
      );
    }

    const application = await client.query<{
      applicant_id: string;
      status: string;
    }>(
      `SELECT applicant_id, status
       FROM public.moderator_applications
       WHERE id = $1
       FOR UPDATE`,
      [applicationId]
    );

    const item = application.rows[0];

    if (!item) {
      throw new AdminRoleError(
        404,
        'Moderator application not found'
      );
    }

    if (item.applicant_id === actorId) {
      throw new AdminRoleError(
        403,
        'Self-review is not permitted'
      );
    }

    if (item.status !== 'pending') {
      throw new AdminRoleError(
        409,
        'Application has already been processed'
      );
    }

    const target = await client.query<{
      status: string;
      email_verified_at: Date | null;
    }>(
      `SELECT status, email_verified_at
       FROM public.users
       WHERE id = $1
       FOR UPDATE`,
      [item.applicant_id]
    );

    const user = target.rows[0];

    if (!user) {
      throw new AdminRoleError(404, 'Applicant not found');
    }

    const targetRoleResult =
      await client.query<{ role: string }>(
        `SELECT role
         FROM public.platform_roles
         WHERE user_id = $1
           AND revoked_at IS NULL`,
        [item.applicant_id]
      );

    const targetRoles =
      targetRoleResult.rows.map(row => row.role);

    if (
      targetRoles.includes('super_admin') ||
      (!isSuperAdmin && targetRoles.includes('admin'))
    ) {
      throw new AdminRoleError(
        403,
        'Privileged applicant is protected'
      );
    }

    let roleAssigned = false;

    if (decision === 'approve') {
      if (
        user.status !== 'active' ||
        !user.email_verified_at
      ) {
        throw new AdminRoleError(
          409,
          'Applicant must be active and email verified'
        );
      }

      const roleResult = await client.query(
        `INSERT INTO public.platform_roles
           (user_id, role, approved_by)
         VALUES ($1, 'approved_moderator', $2)
         ON CONFLICT (user_id, role)
           WHERE revoked_at IS NULL
         DO NOTHING
         RETURNING id`,
        [item.applicant_id, actorId]
      );

      roleAssigned = roleResult.rowCount === 1;

      if (roleAssigned) {
        await recordAdministrativeAudit(client, {
          actorId,
          action: 'admin.role.approved',
          resourceType: 'user',
          resourceId: item.applicant_id,
          details: {
            role: 'approved_moderator',
            previousState: 'not_assigned',
            newState: 'assigned',
            applicationId,
            roleRecordId: roleResult.rows[0].id
          }
        });
      }
    }

    const newStatus =
      decision === 'approve' ? 'approved' : 'rejected';

    const result = await client.query(
      `UPDATE public.moderator_applications
       SET status = $2,
           reviewed_by = $3,
           reviewed_at = NOW(),
           decision_note = $4
       WHERE id = $1
       RETURNING
         id,
         applicant_id,
         status,
         reviewed_at,
         decision_note`,
      [
        applicationId,
        newStatus,
        actorId,
        note.trim()
      ]
    );

    await recordAdministrativeAudit(client, {
      actorId,
      action:
        decision === 'approve'
          ? 'admin.moderator.approved'
          : 'admin.moderator.rejected',
      resourceType: 'moderator_application',
      resourceId: applicationId,
      details: {
        applicantId: item.applicant_id,
        previousState: 'pending',
        newState: newStatus,
        decisionNote: note.trim(),
        roleAssigned
      }
    });

    await client.query('COMMIT');

    return {
      application: result.rows[0],
      roleAssigned
    };

  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
