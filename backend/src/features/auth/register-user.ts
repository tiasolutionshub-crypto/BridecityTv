import { db } from '../../shared/database';
import { hashPassword, PASSWORD_ALGORITHM } from './auth-security';
import { generateEmailVerificationToken } from './email-verification';
import {
  validateRegistration,
  type RegistrationInput
} from './registration-validation';

export interface RegisteredUser {
  id: string;
  email: string;
  displayName: string;
  status: string;
}

export class DuplicateEmailError extends Error {
  constructor() {
    super('Email address is already registered');
    this.name = 'DuplicateEmailError';
  }
}

export interface RegistrationWithVerification {
  user: RegisteredUser;
  verificationToken: string;
  verificationExpiresAt: Date;
}

export async function registerUserWithVerification(
  input: unknown
): Promise<RegistrationWithVerification> {
  const data: RegistrationInput = validateRegistration(input);
  const passwordHash = await hashPassword(data.password);
  const client = await db.connect();

  try {
    await client.query('BEGIN');

    const result = await client.query<{
      id: string;
      email: string;
      display_name: string;
      status: string;
    }>(
      `INSERT INTO users (email, display_name, status)
       VALUES ($1, $2, 'pending')
       RETURNING id, email, display_name, status`,
      [data.email, data.displayName]
    );

    const user = result.rows[0];

    if (!user) {
      throw new Error('User creation failed');
    }

    await client.query(
      `INSERT INTO user_credentials
         (user_id, password_hash, algorithm, password_changed_at)
       VALUES ($1, $2, $3, NOW())`,
      [user.id, passwordHash, PASSWORD_ALGORITHM]
    );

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

    return {
      user: {
        id: user.id,
        email: user.email,
        displayName: user.display_name,
        status: user.status
      },
      verificationToken: verification.token,
      verificationExpiresAt: verification.expiresAt
    };
  } catch (error) {
    await client.query('ROLLBACK');

    if (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      error.code === '23505' &&
      'constraint' in error &&
      error.constraint === 'users_email_ci_uq'
    ) {
      throw new DuplicateEmailError();
    }

    throw error;
  } finally {
    client.release();
  }
}


// Public-facing registration function: never returns the raw token.
export async function registerUser(
  input: unknown
): Promise<RegisteredUser> {
  const result = await registerUserWithVerification(input);
  return result.user;
}
