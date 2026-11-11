import {
  registerUserWithVerification,
  type RegisteredUser
} from './register-user';

import { emailDelivery } from './email-delivery';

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
    throw new VerificationEmailDeliveryError();
  }

  return result.user;
}
