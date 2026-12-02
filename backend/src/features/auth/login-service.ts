import { db } from '../../shared/database';
import {
  verifyPassword,
  generateSessionToken,
  hashSessionToken
} from './auth-security';

export class InvalidLoginError extends Error {
  constructor() {
    super('Invalid email or password');
    this.name = 'InvalidLoginError';
  }
}

export interface LoginResult {
  user: {
    id: string;
    email: string;
    displayName: string;
    status: string;
  };
  sessionToken: string;
  expiresAt: Date;
}

export async function loginUser(input: unknown): Promise<LoginResult> {
  if (
    typeof input !== 'object' ||
    input === null ||
    Array.isArray(input)
  ) {
    throw new InvalidLoginError();
  }

  const data = input as Record<string, unknown>;

  if (
    typeof data.email !== 'string' ||
    typeof data.password !== 'string'
  ) {
    throw new InvalidLoginError();
  }

  const email = data.email.trim().toLowerCase();
  const password = data.password;

  if (
    email.length === 0 ||
    email.length > 254 ||
    password.length === 0 ||
    password.length > 128
  ) {
    throw new InvalidLoginError();
  }

  const result = await db.query<{
    id: string;
    email: string;
    display_name: string;
    status: string;
    email_verified_at: Date | null;
    password_hash: string;
  }>(
    `SELECT
       u.id,
       u.email,
       u.display_name,
       u.status,
       u.email_verified_at,
       c.password_hash
     FROM users AS u
     JOIN user_credentials AS c ON c.user_id = u.id
     WHERE lower(u.email) = $1
     LIMIT 1`,
    [email]
  );

  const account = result.rows[0];

  if (!account) {
    throw new InvalidLoginError();
  }

  const passwordValid = await verifyPassword(
    account.password_hash,
    password
  );

  if (
    !passwordValid ||
    account.status !== 'active' ||
    account.email_verified_at === null
  ) {
    throw new InvalidLoginError();
  }

  const sessionToken = generateSessionToken();
  const tokenHash = hashSessionToken(sessionToken);
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

  const sessionResult = await db.query(
    `INSERT INTO user_sessions
       (user_id, token_hash, expires_at)
     SELECT id, $2, $3
     FROM users
     WHERE id = $1
       AND status = 'active'
       AND email_verified_at IS NOT NULL
     RETURNING id`,
    [account.id, tokenHash, expiresAt]
  );

  if (sessionResult.rowCount !== 1) {
    throw new InvalidLoginError();
  }

  return {
    user: {
      id: account.id,
      email: account.email,
      displayName: account.display_name,
      status: account.status
    },
    sessionToken,
    expiresAt
  };
}
