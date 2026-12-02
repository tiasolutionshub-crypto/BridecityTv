import {
  registerUserWithVerification,
  type RegisteredUser
} from './register-user';

import { emailDelivery } from './email-delivery';
import { db } from '../../shared/database';
import { hashSessionToken } from './auth-security';

export class VerificationEmailDeliveryError extends Error {
  constructor() {
    super('Registration created, but verification email delivery failed');
    this.name = 'VerificationEmailDeliveryError';
  }
}

export async function registerAndSendVerification(
  input: unknown
): Promise<RegisteredUser> {
  const result = await registerUserWithVerification(input);

  try {
    await emailDelivery.sendVerificationEmail({
      recipientEmail: result.user.email,
      recipientName: result.user.displayName,
      verificationToken: result.verificationToken,
      expiresAt: result.verificationExpiresAt
    });
  } catch {
    try {
      await db.query(
        `UPDATE auth_tokens
         SET used_at = NOW()
         WHERE user_id = $1
           AND token_hash = $2
           AND purpose = 'verify_email'
           AND used_at IS NULL`,
        [
          result.user.id,
          hashSessionToken(result.verificationToken)
        ]
      );
    } catch (cleanupError) {
      console.error(
        'Initial verification token cleanup failed',
        cleanupError instanceof Error
          ? cleanupError.name
          : 'UnknownError'
      );
    }

    throw new VerificationEmailDeliveryError();
  }

  return result.user;
}
