import { db } from '../../shared/database';
import {
  generateSessionToken,
  hashSessionToken,
  hashPassword,
  PASSWORD_ALGORITHM
} from './auth-security';

export const PASSWORD_RESET_TTL_MINUTES = 30;

export class InvalidPasswordResetError extends Error {
  constructor() {
    super('Invalid or expired password reset link');
    this.name = 'InvalidPasswordResetError';
  }
}

export class InvalidNewPasswordError extends Error {
  constructor() {
    super('Password must contain 8–128 characters');
    this.name = 'InvalidNewPasswordError';
  }
}

export interface PasswordResetRequest {
  recipientEmail: string;
  recipientName: string;
  resetToken: string;
  expiresAt: Date;
}

export async function createPasswordResetRequest(
  input: unknown
): Promise<PasswordResetRequest | null> {
  if (
    typeof input !== 'object' ||
    input === null ||
    Array.isArray(input)
  ) {
    return null;
  }

  const data = input as Record<string, unknown>;

  if (typeof data.email !== 'string') return null;

  const email = data.email.trim().toLowerCase();

  if (
    email.length > 254 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
  ) {
    return null;
  }

  const client = await db.connect();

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
         AND status = 'active'
         AND email_verified_at IS NOT NULL
       FOR UPDATE`,
      [email]
    );

    const user = result.rows[0];

    if (!user) {
      await client.query('COMMIT');
      return null;
    }

    const token = generateSessionToken();
    const tokenHash = hashSessionToken(token);
    const expiresAt = new Date(
      Date.now() + PASSWORD_RESET_TTL_MINUTES * 60 * 1000
    );

    await client.query(
      `UPDATE auth_tokens
       SET used_at = NOW()
       WHERE user_id = $1
         AND purpose = 'password_reset'
         AND used_at IS NULL`,
      [user.id]
    );

    await client.query(
      `INSERT INTO auth_tokens
         (user_id, email, purpose, token_hash, expires_at)
       VALUES ($1, $2, 'password_reset', $3, $4)`,
      [user.id, user.email, tokenHash, expiresAt]
    );

    await client.query('COMMIT');

    return {
      recipientEmail: user.email,
      recipientName: user.display_name,
      resetToken: token,
      expiresAt
    };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function resetPassword(
  token: unknown,
  newPassword: unknown
): Promise<void> {
  if (
    typeof newPassword !== 'string' ||
    newPassword.length < 8 ||
    newPassword.length > 128
  ) {
    throw new InvalidNewPasswordError();
  }

  if (
    typeof token !== 'string' ||
    !/^[A-Za-z0-9_-]{43}$/.test(token)
  ) {
    throw new InvalidPasswordResetError();
  }

  const tokenHash = hashSessionToken(token);
  const passwordHash = await hashPassword(newPassword);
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
         AND t.purpose = 'password_reset'
         AND t.used_at IS NULL
         AND t.expires_at > NOW()
         AND u.status = 'active'
         AND u.email_verified_at IS NOT NULL
         AND LOWER(u.email) = LOWER(t.email)
       FOR UPDATE OF t, u`,
      [tokenHash]
    );

    const record = result.rows[0];

    if (!record) {
      await client.query('ROLLBACK');
      throw new InvalidPasswordResetError();
    }

    const updated = await client.query(
      `UPDATE user_credentials
       SET password_hash = $2,
           algorithm = $3,
           password_changed_at = NOW()
       WHERE user_id = $1`,
      [record.user_id, passwordHash, PASSWORD_ALGORITHM]
    );

    if (updated.rowCount !== 1) {
      throw new Error('Password update failed');
    }

    await client.query(
      `DELETE FROM user_sessions
       WHERE user_id = $1`,
      [record.user_id]
    );

    const consumed = await client.query(
      `UPDATE auth_tokens
       SET used_at = NOW()
       WHERE id = $1
         AND used_at IS NULL`,
      [record.id]
    );

    if (consumed.rowCount !== 1) {
      throw new Error('Password reset token consumption failed');
    }

    await client.query(
      `UPDATE auth_tokens
       SET used_at = NOW()
       WHERE user_id = $1
         AND purpose = 'password_reset'
         AND used_at IS NULL`,
      [record.user_id]
    );

    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
