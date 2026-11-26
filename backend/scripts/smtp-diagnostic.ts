import 'dotenv/config';
import nodemailer from 'nodemailer';

async function main() {
  const host = process.env.SMTP_HOST;
  const port = Number(process.env.SMTP_PORT);
  const username = process.env.SMTP_USER;
  const password = process.env.SMTP_PASSWORD;
  const sender = process.env.SMTP_FROM;

  if (!host || !sender) {
    console.log(JSON.stringify({
      category: 'configuration',
      result: 'missing-host-or-sender'
    }));
    process.exitCode = 1;
    return;
  }

  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    console.log(JSON.stringify({
      category: 'configuration',
      result: 'invalid-port'
    }));
    process.exitCode = 1;
    return;
  }

  if (!username || !password) {
    console.log(JSON.stringify({
      category: 'authentication',
      result: 'missing-username-or-password'
    }));
    process.exitCode = 1;
    return;
  }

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
    },
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 15000
  });

  try {
    await transporter.verify();
    console.log(JSON.stringify({
      category: 'smtp',
      result: 'transport-verified'
    }));
  } catch (error) {
    let category = 'smtp';
    let code = 'unknown';

    if (error && typeof error === 'object') {
      const details = error as {
        code?: unknown;
        responseCode?: unknown;
        errno?: unknown;
      };

      if (typeof details.code === 'string') {
        code = details.code;
        if (
          details.code === 'ENOTFOUND' ||
          details.code === 'EAI_AGAIN'
        ) {
          category = 'dns';
        } else if (
          details.code === 'ECONNREFUSED' ||
          details.code === 'ETIMEDOUT' ||
          details.code === 'ECONNRESET'
        ) {
          category = 'tcp';
        } else if (
          details.code === 'EAUTH' ||
          details.code === 'ELOGIN'
        ) {
          category = 'authentication';
        } else if (
          details.code === 'ETLS' ||
          details.code === 'ESOCKET'
        ) {
          category = 'tls';
        }
      }

      if (
        typeof details.responseCode === 'number' &&
        details.responseCode >= 500 &&
        details.responseCode < 600
      ) {
        category = 'smtp-rejection';
      }
    }

    console.log(JSON.stringify({
      category,
      result: 'transport-failed',
      code
    }));
    process.exitCode = 1;
  } finally {
    transporter.close();
  }
}

void main();
