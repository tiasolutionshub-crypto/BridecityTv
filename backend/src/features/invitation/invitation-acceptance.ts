import { createHash } from 'node:crypto';
import { db } from '../../shared/database';

export class InvitationAcceptanceInputError extends Error {}
export class InvitationAcceptanceDeniedError extends Error {}
export class InvitationAcceptanceConflictError extends Error {}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function acceptProgrammeInvitation(
  actorId: string,
  input: unknown
) {
  if (!UUID_PATTERN.test(actorId)) {
    throw new InvitationAcceptanceDeniedError();
  }

  if (
    !input ||
    typeof input !== 'object' ||
    Array.isArray(input)
  ) {
    throw new InvitationAcceptanceInputError(
      'Invalid invitation request'
    );
  }

  const body = input as Record<string, unknown>;

  if (
    Object.keys(body).length !== 1 ||
    typeof body.token !== 'string' ||
    !/^[A-Za-z0-9_-]{43}$/.test(body.token)
  ) {
    throw new InvitationAcceptanceInputError(
      'Invalid invitation token'
    );
  }

  const tokenHash = createHash('sha256')
    .update(body.token, 'utf8')
    .digest();

  const client = await db.connect();

  try {
    await client.query('BEGIN');

    const invitationResult = await client.query<{
      id: string;
      programme_id: string;
      intended_user_id: string | null;
      email: string;
      status: string;
      expires_at: Date;
    }>(
      `SELECT
         id,
         programme_id,
         intended_user_id,
         email,
         status,
         expires_at
       FROM public.invitations
       WHERE token_hash = $1
       `,
      [tokenHash]
    );

    const invitation = invitationResult.rows[0];

    if (!invitation) {
      throw new InvitationAcceptanceDeniedError();
    }

    const userResult = await client.query<{
      id: string;
      email: string;
    }>(
      `SELECT id, email
       FROM public.users
       WHERE id = $1
         AND status = 'active'
         AND email_verified_at IS NOT NULL`,
      [actorId]
    );

    const user = userResult.rows[0];

    if (
      !user ||
      invitation.intended_user_id !== user.id ||
      invitation.email.toLowerCase() !== user.email.toLowerCase()
    ) {
      throw new InvitationAcceptanceDeniedError();
    }

    if (
      invitation.status !== 'pending' ||
      new Date(invitation.expires_at).getTime() <= Date.now()
    ) {
      throw new InvitationAcceptanceConflictError();
    }

    const programmeResult = await client.query<{
      id: string;
      status: string;
    }>(
      `SELECT id, status
       FROM public.programmes
       WHERE id = $1
       FOR UPDATE`,
      [invitation.programme_id]
    );

    const programme = programmeResult.rows[0];

    if (
      !programme ||
      programme.status !== 'published'
    ) {
      throw new InvitationAcceptanceConflictError();
    }

    const lockedInvitationResult = await client.query<{
      id: string;
      programme_id: string;
      intended_user_id: string | null;
      email: string;
      status: string;
      expires_at: Date;
    }>(
      `SELECT id, programme_id, intended_user_id, email, status, expires_at
       FROM public.invitations
       WHERE id = $1 AND token_hash = $2
       FOR UPDATE`,
      [invitation.id, tokenHash]
    );
    const lockedInvitation = lockedInvitationResult.rows[0];
    if (!lockedInvitation || lockedInvitation.programme_id !== programme.id) {
      throw new InvitationAcceptanceDeniedError();
    }
    if (
      lockedInvitation.status !== 'pending' ||
      new Date(lockedInvitation.expires_at).getTime() <= Date.now()
    ) {
      throw new InvitationAcceptanceConflictError();
    }

    await client.query(
      `UPDATE public.invitations
       SET status = 'accepted',
           accepted_at = NOW()
       WHERE id = $1`,
      [lockedInvitation.id]
    );

    await client.query(
      `INSERT INTO public.audit_events (
         actor_id,
         action,
         resource_type,
         resource_id,
         details
       )
       VALUES (
         $1,
         'invitation_accepted',
         'invitation',
         $2,
         $3::jsonb
       )`,
      [
        actorId,
        lockedInvitation.id,
        JSON.stringify({
          programmeId: lockedInvitation.programme_id
        })
      ]
    );

    await client.query('COMMIT');

    return {
      invitationId: lockedInvitation.id,
      programmeId: lockedInvitation.programme_id,
      status: 'accepted'
    };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
