import { db } from '../../shared/database';
import { generateEmailVerificationToken } from './email-verification';
import { emailDelivery } from './email-delivery';

export async function resendVerificationEmail(
  input: unknown
): Promise<void> {
  if (
    input === null ||
    typeof input !== 'object' ||
    Array.isArray(input) ||
    !('email' in input) ||
    typeof input.email !== 'string'
  ) {
    return;
  }

  const email = input.email.trim().toLowerCase();

  if (
    email.length > 254 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
  ) {
    return;
  }

  const client = await db.connect();
  let committed = false;

  try {
    await client.query('BEGIN');

    const result = await client.query<{
      id: string;
      email: string;
      display_name: string;
    }>(
      `SELECT id, email, display_name
       FROM users
       WHERE LOWER(email) = $1
         AND status = 'pending'
       FOR UPDATE`,
      [email]
    );

    const user = result.rows[0];

    if (!user) {
      await client.query('ROLLBACK');
      return;
    }

    const recent = await client.query(
      `SELECT 1
       FROM auth_tokens
       WHERE user_id = $1
         AND purpose = 'verify_email'
         AND used_at IS NULL
         AND created_at >
           NOW() - INTERVAL '1 minute'
       LIMIT 1`,
      [user.id]
    );

    if (recent.rowCount) {
      await client.query('ROLLBACK');
      return;
    }

    const verification = generateEmailVerificationToken();

    await client.query(
      `INSERT INTO auth_tokens
         (user_id, email, purpose, token_hash, expires_at)
       VALUES ($1, $2, 'verify_email', $3, $4)`,
      [
        user.id,
        user.email,
        verification.tokenHash,
        verification.expiresAt
      ]
    );

    await client.query('COMMIT');
    committed = true;

    try {
      await emailDelivery.sendVerificationEmail({
        recipientEmail: user.email,
        recipientName: user.display_name,
        verificationToken: verification.token,
        expiresAt: verification.expiresAt
      });
    } catch (deliveryError) {
      try {
        await db.query(
          `UPDATE auth_tokens
           SET used_at = NOW()
           WHERE token_hash = $1
             AND purpose = 'verify_email'
             AND used_at IS NULL`,
          [verification.tokenHash]
        );
      } catch (cleanupError) {
        console.error(
          'Verification resend token cleanup failed',
          cleanupError instanceof Error
            ? cleanupError.name
            : 'UnknownError'
        );
      }

      throw deliveryError;
    }
  } catch (error) {
    if (!committed) {
      await client.query('ROLLBACK');
    }
    throw error;
  } finally {
    client.release();
  }
}
