import nodemailer from 'nodemailer';

export interface VerificationEmail {
  recipientEmail: string;
  recipientName: string;
  verificationToken: string;
  expiresAt: Date;
}

export interface PasswordResetEmail {
  recipientEmail: string;
  recipientName: string;
  resetToken: string;
  expiresAt: Date;
}

export interface EmailDeliveryService {
  sendPasswordResetEmail(message: PasswordResetEmail): Promise<void>;
  sendVerificationEmail(message: VerificationEmail): Promise<void>;
}

export class EmailDeliveryNotConfiguredError extends Error {
  constructor() {
    super('Email delivery service is not configured');
    this.name = 'EmailDeliveryNotConfiguredError';
  }
}

export const emailDelivery: EmailDeliveryService = {
  async sendPasswordResetEmail(message): Promise<void> {
    const host = process.env.SMTP_HOST;
    const port = Number(process.env.SMTP_PORT);
    const username = process.env.SMTP_USER;
    const password = process.env.SMTP_PASSWORD;
    const sender = process.env.SMTP_FROM;
    const publicUrl = process.env.PUBLIC_APP_URL;

    if (
      !host ||
      !Number.isInteger(port) ||
      port < 1 ||
      port > 65535 ||
      !username ||
      !password ||
      !sender ||
      !publicUrl
    ) {
      throw new EmailDeliveryNotConfiguredError();
    }

    const appUrl = new URL(publicUrl);

    if (
      appUrl.protocol !== 'https:' &&
      !(appUrl.protocol === 'http:' &&
        ['localhost', '127.0.0.1'].includes(appUrl.hostname))
    ) {
      throw new EmailDeliveryNotConfiguredError();
    }

    const baseUrl = appUrl.toString();
    const resetUrl = new URL(
      'reset-password',
      baseUrl.endsWith('/') ? baseUrl : baseUrl + '/'
    );

    resetUrl.searchParams.set('token', message.resetToken);

    const transporter = nodemailer.createTransport({
      host,
      port,
      secure: port === 465,
      requireTLS: port !== 465,
      auth: {
        user: username,
        pass: password
      },
      tls: {
        minVersion: 'TLSv1.2'
      }
    });

    await transporter.sendMail({
      from: sender,
      to: message.recipientEmail,
      subject: 'Reset your Bride City Connect password',
      text: [
        `Hello ${message.recipientName},`,
        '',
        'A password reset was requested for your Bride City Connect account.',
        '',
        'Use this link to set a new password:',
        resetUrl.toString(),
        '',
        'This link expires in 30 minutes and can only be used once.',
        '',
        'If you did not request this change, you can ignore this email.'
      ].join('\n')
    });
  },
  async sendVerificationEmail(message): Promise<void> {
    const host = process.env.SMTP_HOST;
    const port = Number(process.env.SMTP_PORT);
    const username = process.env.SMTP_USER;
    const password = process.env.SMTP_PASSWORD;
    const sender = process.env.SMTP_FROM;
    const publicUrl = process.env.PUBLIC_APP_URL;

    if (
      !host ||
      !Number.isInteger(port) ||
      port < 1 ||
      port > 65535 ||
      !username ||
      !password ||
      !sender ||
      !publicUrl
    ) {
      throw new EmailDeliveryNotConfiguredError();
    }

    const appUrl = new URL(publicUrl);

    if (
      appUrl.protocol !== 'https:' &&
      !(appUrl.protocol === 'http:' &&
        ['localhost', '127.0.0.1'].includes(appUrl.hostname))
    ) {
      throw new EmailDeliveryNotConfiguredError();
    }

    const verificationUrl = new URL('verify-email', appUrl.toString().endsWith('/') ? appUrl : appUrl.toString() + '/');
    verificationUrl.searchParams.set(
      'token',
      message.verificationToken
    );

    const transporter = nodemailer.createTransport({
      host,
      port,
      secure: port === 465,
      requireTLS: port !== 465,
      auth: {
        user: username,
        pass: password
      },
      tls: {
        minVersion: 'TLSv1.2'
      }
    });

    await transporter.sendMail({
      from: sender,
      to: message.recipientEmail,
      subject: 'Verify your Bride City Connect account',
      text: [
        `Hello ${message.recipientName},`,
        '',
        'Please verify your Bride City Connect account:',
        verificationUrl.toString(),
        '',
        'This verification link expires in 24 hours.',
        'If you did not register, please ignore this email.'
      ].join('\n')
    });
  }
};
