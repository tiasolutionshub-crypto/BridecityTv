import { db } from '../../shared/database';
import {
  generateSessionToken,
  hashSessionToken
} from './auth-security';

export const EMAIL_VERIFICATION_TTL_HOURS = 24;

export function generateEmailVerificationToken() {
  const token = generateSessionToken();
  const tokenHash = hashSessionToken(token);

  const expiresAt = new Date(
    Date.now() + EMAIL_VERIFICATION_TTL_HOURS * 60 * 60 * 1000
  );

  return { token, tokenHash, expiresAt };
}

export interface EmailVerificationToken {
  token: string;
  expiresAt: Date;
}

export async function createEmailVerificationToken(
  userId: string,
  email: string
): Promise<EmailVerificationToken> {
  const token = generateSessionToken();
  const tokenHash = hashSessionToken(token);

  const expiresAt = new Date(
    Date.now() + EMAIL_VERIFICATION_TTL_HOURS * 60 * 60 * 1000
  );

  const client = await db.connect();

  try {
    await client.query('BEGIN');

    await client.query(
      `UPDATE auth_tokens
       SET used_at = NOW()
       WHERE user_id = $1
         AND purpose = 'verify_email'
         AND used_at IS NULL`,
      [userId]
    );

    await client.query(
      `INSERT INTO auth_tokens
         (user_id, email, purpose, token_hash, expires_at)
       VALUES ($1, $2, 'verify_email', $3, $4)`,
      [userId, email, tokenHash, expiresAt]
    );

    await client.query('COMMIT');

    return { token, expiresAt };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function verifyEmailToken(token: string): Promise<boolean> {
  if (
    typeof token !== 'string' ||
    !/^[A-Za-z0-9_-]{43}$/.test(token)
  ) {
    return false;
  }

  const tokenHash = hashSessionToken(token);
  const client = await db.connect();

  try {
    await client.query('BEGIN');

    const result = await client.query<{
      id: string;
      user_id: string;
    }>(
      `SELECT t.id, t.user_id
       FROM auth_tokens t
       JOIN users u ON u.id = t.user_id
       WHERE t.token_hash = $1
         AND t.purpose = 'verify_email'
         AND t.used_at IS NULL
         AND t.expires_at > NOW()
         AND u.status = 'pending'
         AND LOWER(u.email) = LOWER(t.email)
       FOR UPDATE OF t, u`,
      [tokenHash]
    );

    const record = result.rows[0];

    if (!record) {
      await client.query('ROLLBACK');
      return false;
    }

    const activated = await client.query(
      `UPDATE users
       SET status = 'active',
           email_verified_at = NOW(),
           updated_at = NOW()
       WHERE id = $1
         AND status = 'pending'`,
      [record.user_id]
    );

    if (activated.rowCount !== 1) {
      throw new Error('Account activation failed');
    }

    const consumed = await client.query(
      `UPDATE auth_tokens
       SET used_at = NOW()
       WHERE id = $1
         AND used_at IS NULL`,
      [record.id]
    );

    if (consumed.rowCount !== 1) {
      throw new Error('Token consumption failed');
    }

    await client.query('COMMIT');
    return true;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
