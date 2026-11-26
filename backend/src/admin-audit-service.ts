import type { PoolClient } from 'pg';

export type AdministrativeAuditAction =
  | 'admin.role.approved'
  | 'admin.role.revoked'
  | 'admin.user.suspended'
  | 'admin.user.reactivated'
  | 'admin.moderator.approved'
  | 'admin.moderator.rejected'
  | 'admin.super_admin.initialized';

export interface AdministrativeAuditEvent {
  actorId: string;
  action: AdministrativeAuditAction;
  resourceType: 'user' | 'moderator_application';
  resourceId: string;
  details: Record<string, unknown>;
}

export async function recordAdministrativeAudit(
  client: PoolClient,
  event: AdministrativeAuditEvent
): Promise<void> {
  await client.query(
    `INSERT INTO public.audit_events (
       actor_id,
       action,
       resource_type,
       resource_id,
       details
     )
     VALUES ($1, $2, $3, $4, $5::jsonb)`,
    [
      event.actorId,
      event.action,
      event.resourceType,
      event.resourceId,
      JSON.stringify(event.details)
    ]
  );
}
