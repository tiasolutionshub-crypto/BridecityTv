import { randomBytes, createHash } from 'node:crypto';
import { db } from '../../shared/database';
import {
  InvitationInputError,
  InvitationPermissionError,
  InvitationProgrammeNotFoundError,
  InvitationConflictError
} from './invitation-issuance';

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const EMAIL_PATTERN =
  /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/;

export async function reissueProgrammeInvitation(
  actorId: string,
  programmeId: string,
  input: unknown
) {
  if (!UUID_PATTERN.test(actorId)) {
    throw new InvitationPermissionError();
  }

  if (!UUID_PATTERN.test(programmeId)) {
    throw new InvitationProgrammeNotFoundError();
  }

  if (
    !input ||
    typeof input !== 'object' ||
    Array.isArray(input)
  ) {
    throw new InvitationInputError('Invalid reissue request');
  }

  const body = input as Record<string, unknown>;

  if (
    Object.keys(body).length !== 1 ||
    typeof body.email !== 'string'
  ) {
    throw new InvitationInputError(
      'Only recipient email is accepted'
    );
  }

  const email = body.email.trim().toLowerCase();

  if (
    email.length < 5 ||
    email.length > 254 ||
    !EMAIL_PATTERN.test(email)
  ) {
    throw new InvitationInputError('Invalid recipient email');
  }

  const client = await db.connect();

  try {
    await client.query('BEGIN');

    const permission = await client.query(
      `SELECT u.id
       FROM public.users u
       JOIN public.platform_roles pr
         ON pr.user_id = u.id
       WHERE u.id = $1
         AND u.status = 'active'
         AND u.email_verified_at IS NOT NULL
         AND pr.role = 'approved_moderator'
         AND pr.revoked_at IS NULL
       FOR UPDATE OF u, pr`,
      [actorId]
    );

    if (permission.rowCount !== 1) {
      throw new InvitationPermissionError();
    }

    const programmeResult = await client.query<{
      id: string;
      moderator_id: string;
      status: string;
    }>(
      `SELECT id, moderator_id, status
       FROM public.programmes
       WHERE id = $1
       FOR UPDATE`,
      [programmeId]
    );

    const programme = programmeResult.rows[0];

    if (!programme) {
      throw new InvitationProgrammeNotFoundError();
    }

    if (programme.moderator_id !== actorId) {
      throw new InvitationPermissionError();
    }

    if (
      programme.status === 'cancelled' ||
      programme.status === 'completed' ||
      programme.status === 'suspended'
    ) {
      throw new InvitationConflictError();
    }

    const recipient = await client.query<{ id: string }>(
      `SELECT id
       FROM public.users
       WHERE lower(email) = $1
         AND status = 'active'
         AND email_verified_at IS NOT NULL
       LIMIT 1`,
      [email]
    );

    if (!recipient.rows[0]) {
      throw new InvitationInputError(
        'Recipient must have a verified active account'
      );
    }

    const existing = await client.query<{ id: string }>(
      `SELECT id
       FROM public.invitations
       WHERE programme_id = $1
         AND lower(email) = $2
         AND status = 'pending'
         AND expires_at > NOW()
       FOR UPDATE`,
      [programmeId, email]
    );

    if (!existing.rowCount) {
      throw new InvitationConflictError();
    }

    const previousIds = existing.rows.map(row => row.id);

    await client.query(
      `UPDATE public.invitations
       SET status = 'revoked'
       WHERE id = ANY($1::uuid[])`,
      [previousIds]
    );

    const token = randomBytes(32).toString('base64url');

    const tokenHash = createHash('sha256')
      .update(token, 'utf8')
      .digest();

    const inserted = await client.query<{ id: string }>(
      `INSERT INTO public.invitations (
         programme_id,
         email,
         intended_user_id,
         token_hash,
         guest_allowed,
         expires_at,
         created_by
       )
       VALUES (
         $1, $2, $3, $4, false,
         NOW() + INTERVAL '7 days',
         $5
       )
       RETURNING id`,
      [
        programmeId,
        email,
        recipient.rows[0].id,
        tokenHash,
        actorId
      ]
    );

    const invitation = inserted.rows[0];

    if (!invitation) {
      throw new Error('Invitation reissue insertion failed');
    }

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
         'invitation_reissued',
         'invitation',
         $2,
         $3::jsonb
       )`,
      [
        actorId,
        invitation.id,
        JSON.stringify({
          programmeId,
          recipientUserId: recipient.rows[0].id,
          revokedInvitationIds: previousIds
        })
      ]
    );

    await client.query('COMMIT');

    return {
      invitationId: invitation.id,
      programmeId,
      recipientEmail: email,
      expiresInDays: 7,
      deliveryStatus: 'not_sent',
      token
    };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
