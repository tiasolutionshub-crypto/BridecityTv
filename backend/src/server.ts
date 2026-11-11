import { registerProgrammeDraftListRoute } from './programme-draft-list-routes';
import 'dotenv/config';
import Fastify from 'fastify';
import { readFile } from 'node:fs/promises';
import rateLimit from '@fastify/rate-limit';
import cookie from '@fastify/cookie';
import csrfProtection from '@fastify/csrf-protection';
import {
  SESSION_COOKIE_NAME,
  SESSION_COOKIE_OPTIONS,
  SESSION_COOKIE_CLEAR_OPTIONS
} from './session-cookie';
import { checkDatabaseConnection, db } from './database';
import { DuplicateEmailError } from './register-user';
import { verifyEmailToken } from './email-verification';
import { loginUser, InvalidLoginError } from './login-service';
import { validateSession, revokeSession } from './session-service';
import {
  registerAndSendVerification,
  VerificationEmailDeliveryError
} from './registration-service';

import {
  createPasswordResetRequest,
  resetPassword,
  InvalidPasswordResetError,
  InvalidNewPasswordError
} from './password-recovery';
import { emailDelivery } from './email-delivery';
import { registerProgrammeCreationRoute } from './programme-routes';
import { registerProgrammeEditingRoute } from './programme-edit-routes';
import { registerConferencePermissionRoute } from './conference-permission-routes';
import { registerInvitationRoutes } from './invitation-routes';

const app = Fastify({
  logger: true,
  bodyLimit: 16 * 1024
});

async function configureServer() {
  // Authentication responses must not be cached.
  app.addHook('onSend', async (request, reply, payload) => {
    if (request.url.startsWith('/api/v1/auth/')) {
      reply.header('Cache-Control', 'no-store');
    }

    return payload;
  });

  await app.register(cookie);
  await app.register(csrfProtection);

  await app.register(rateLimit, {
    global: false,
    max: 5,
    timeWindow: '15 minutes'
  });

  registerProgrammeCreationRoute(app);
  registerProgrammeDraftListRoute(app);
  registerProgrammeEditingRoute(app);
  registerConferencePermissionRoute(app);
  registerInvitationRoutes(app);

  app.get('/health', async () => {
    return {
      status: 'ok',
      service: 'bride-city-connect-v2',
      version: '0.1.0'
    };
  });

  app.get('/health/database', async (request, reply) => {
    try {
      const connection = await checkDatabaseConnection();

      return {
        status: 'ok',
        service: 'bride-city-connect-v2',
        database: connection?.current_database,
        user: connection?.current_user
      };
    } catch (error) {
      request.log.error(error, 'Database health check failed');

      return reply.code(503).send({
        status: 'error',
        database: 'unavailable'
      });
    }
  });

  app.get('/api/v1/programmes', async (request, reply) => {
    try {
      const result = await db.query(
        `SELECT id, title, description, category,
                starts_at, ends_at, timezone, capacity,
                access_policy, admission_policy
         FROM programmes
         WHERE visibility = 'public'
           AND status = 'published'
         ORDER BY starts_at ASC, id ASC
         LIMIT 100`
      );

      return {
        programmes: result.rows,
        count: result.rowCount
      };
    } catch (error) {
      request.log.error(error, 'Programme listing failed');

      return reply.code(503).send({
        status: 'error',
        message: 'Programme listing unavailable'
      });
    }
  });



  app.get('/verify-email', async (_request, reply) => {
    const html = await readFile(
      new URL('file://' + process.cwd() + '/public/verify-email.html'),
      'utf8'
    );

    return reply
      .header('Cache-Control', 'no-store')
      .header('Referrer-Policy', 'no-referrer')
      .header('X-Content-Type-Options', 'nosniff')
      .header('Content-Security-Policy',
        "default-src 'none'; script-src 'unsafe-inline'; " +
        "style-src 'unsafe-inline'; connect-src 'self'; " +
        "base-uri 'none'; form-action 'none'; frame-ancestors 'none'")
      .type('text/html; charset=utf-8')
      .send(html);
  });

  app.post(
    '/api/v1/auth/verify-email',
    {
      config: {
        rateLimit: {
          max: 5,
          timeWindow: '15 minutes'
        }
      }
    },
    async (request, reply) => {
      const body = request.body;

      const token =
        body !== null &&
        typeof body === 'object' &&
        !Array.isArray(body) &&
        'token' in body
          ? body.token
          : undefined;

      if (
        typeof token !== 'string' ||
        !/^[A-Za-z0-9_-]{43}$/.test(token)
      ) {
        return reply.code(400).send({
          status: 'error',
          message: 'Invalid or expired verification link'
        });
      }

      try {
        const verified = await verifyEmailToken(token);

        if (!verified) {
          return reply.code(400).send({
            status: 'error',
            message: 'Invalid or expired verification link'
          });
        }

        return reply.code(200).send({
          status: 'success',
          message: 'Email verified successfully'
        });
      } catch {
        request.log.error('Email verification operation failed');

        return reply.code(503).send({
          status: 'error',
          message: 'Email verification temporarily unavailable'
        });
      }
    }
  );

  app.get(
    '/api/v1/auth/csrf-token',
    async (_request, reply) => {
      reply.header('Cache-Control', 'no-store');

      const csrfToken = reply.generateCsrf();

      return reply.send({ csrfToken });
    }
  );

  app.post(
    '/api/v1/auth/browser-logout',
    {
      onRequest: app.csrfProtection
    },
    async (request, reply) => {
      const token = request.cookies[SESSION_COOKIE_NAME];

      try {
        const revoked = await revokeSession(token);

        reply
          .clearCookie(
            SESSION_COOKIE_NAME,
            SESSION_COOKIE_CLEAR_OPTIONS
          )
          .header('Cache-Control', 'no-store');

        if (!revoked) {
          return reply.code(401).send({
            status: 'error',
            message: 'Authentication required'
          });
        }

        return reply.code(200).send({
          status: 'success',
          message: 'Browser logout successful'
        });
      } catch {
        request.log.error('Browser logout operation failed');

        return reply
          .header('Cache-Control', 'no-store')
          .code(503)
          .send({
            status: 'error',
            message: 'Logout temporarily unavailable'
          });
      }
    }
  );

  app.post(
    '/api/v1/auth/logout',
    async (request, reply) => {
      const authorization = request.headers.authorization;

      const token =
        typeof authorization === 'string' &&
        authorization.startsWith('Bearer ')
          ? authorization.slice(7)
          : null;

      try {
        const revoked = await revokeSession(token);

        if (!revoked) {
          return reply
            .header('Cache-Control', 'no-store')
            .code(401)
            .send({
              status: 'error',
              message: 'Authentication required'
            });
        }

        return reply
          .header('Cache-Control', 'no-store')
          .code(200)
          .send({
            status: 'success',
            message: 'Logout successful'
          });
      } catch {
        request.log.error('Logout operation failed');

        return reply.code(503).send({
          status: 'error',
          message: 'Logout temporarily unavailable'
        });
      }
    }
  );

  app.get(
    '/api/v1/auth/browser-me',
    async (request, reply) => {
      const token = request.cookies[SESSION_COOKIE_NAME];

      try {
        const session = await validateSession(token);

        if (!session) {
          return reply
            .header('Cache-Control', 'no-store')
            .code(401)
            .send({
              status: 'error',
              message: 'Authentication required'
            });
        }

        return reply
          .header('Cache-Control', 'no-store')
          .code(200)
          .send({
            status: 'success',
            user: session.user,
            expiresAt: session.expiresAt
          });
      } catch {
        request.log.error('Browser session validation failed');

        return reply
          .header('Cache-Control', 'no-store')
          .code(503)
          .send({
            status: 'error',
            message: 'Authentication temporarily unavailable'
          });
      }
    }
  );

  app.get(
    '/api/v1/auth/me',
    async (request, reply) => {
      const authorization = request.headers.authorization;

      const token =
        typeof authorization === 'string' &&
        authorization.startsWith('Bearer ')
          ? authorization.slice(7)
          : null;

      try {
        const session = await validateSession(token);

        if (!session) {
          return reply
            .header('Cache-Control', 'no-store')
            .code(401)
            .send({
              status: 'error',
              message: 'Authentication required'
            });
        }

        return reply
          .header('Cache-Control', 'no-store')
          .code(200)
          .send({
            status: 'success',
            user: session.user,
            expiresAt: session.expiresAt
          });
      } catch {
        request.log.error('Session validation operation failed');

        return reply.code(503).send({
          status: 'error',
          message: 'Authentication temporarily unavailable'
        });
      }
    }
  );

  app.post(
    '/api/v1/auth/forgot-password',
    {
      onRequest: app.csrfProtection,
      config: {
        rateLimit: {
          max: 3,
          timeWindow: '15 minutes'
        }
      }
    },
    async (request, reply) => {
      const genericResponse = {
        status: 'success',
        message: 'If an eligible account exists, a password reset email will be sent.'
      };

      try {
        const resetRequest = await createPasswordResetRequest(request.body);

        if (resetRequest) {
          await emailDelivery.sendPasswordResetEmail(resetRequest);
        }

        return reply.code(200).send(genericResponse);
      } catch {
        request.log.error('Password reset request processing failed');

        return reply.code(200).send(genericResponse);
      }
    }
  );

  app.post(
    '/api/v1/auth/reset-password',
    {
      onRequest: app.csrfProtection,
      config: {
        rateLimit: {
          max: 5,
          timeWindow: '15 minutes'
        }
      }
    },
    async (request, reply) => {
      const body = request.body;

      const data =
        body !== null &&
        typeof body === 'object' &&
        !Array.isArray(body)
          ? body as Record<string, unknown>
          : {};

      try {
        await resetPassword(data.token, data.newPassword);

        return reply.code(200).send({
          status: 'success',
          message: 'Password updated successfully. Please sign in again.'
        });
      } catch (error) {
        if (error instanceof InvalidNewPasswordError) {
          return reply.code(400).send({
            status: 'error',
            message: error.message
          });
        }

        if (error instanceof InvalidPasswordResetError) {
          return reply.code(400).send({
            status: 'error',
            message: 'Invalid or expired password reset link'
          });
        }

        request.log.error('Password reset operation failed');

        return reply.code(503).send({
          status: 'error',
          message: 'Password reset temporarily unavailable'
        });
      }
    }
  );

  app.post(
    '/api/v1/auth/browser-login',
    {
      onRequest: app.csrfProtection,
      config: {
        rateLimit: {
          max: 5,
          timeWindow: '15 minutes'
        }
      }
    },
    async (request, reply) => {
      try {
        const result = await loginUser(request.body);

        return reply
          .setCookie(
            SESSION_COOKIE_NAME,
            result.sessionToken,
            SESSION_COOKIE_OPTIONS
          )
          .header('Cache-Control', 'no-store')
          .code(200)
          .send({
            status: 'success',
            message: 'Browser login successful',
            user: result.user,
            expiresAt: result.expiresAt
          });
      } catch (error) {
        if (error instanceof InvalidLoginError) {
          return reply.code(401).send({
            status: 'error',
            message: 'Invalid email or password'
          });
        }

        request.log.error('Browser login operation failed');

        return reply.code(503).send({
          status: 'error',
          message: 'Login temporarily unavailable'
        });
      }
    }
  );

  app.post(
    '/api/v1/auth/login',
    {
      config: {
        rateLimit: {
          max: 5,
          timeWindow: '15 minutes'
        }
      }
    },
    async (request, reply) => {
      try {
        const result = await loginUser(request.body);

        return reply
          .header('Cache-Control', 'no-store')
          .code(200)
          .send({
            status: 'success',
            message: 'Login successful',
            user: result.user,
            sessionToken: result.sessionToken,
            expiresAt: result.expiresAt
          });
      } catch (error) {
        if (error instanceof InvalidLoginError) {
          return reply.code(401).send({
            status: 'error',
            message: 'Invalid email or password'
          });
        }

        request.log.error(
          'Login operation failed'
        );

        return reply.code(503).send({
          status: 'error',
          message: 'Login temporarily unavailable'
        });
      }
    }
  );

  app.post(
    '/api/v1/auth/register',
    {
      config: {
        rateLimit: {
          max: 5,
          timeWindow: '15 minutes'
        }
      }
    },
    async (request, reply) => {
      try {
        const user = await registerAndSendVerification(request.body);

        return reply.code(201).send({
          status: 'success',
          message: 'Registration received. Email verification is required.',
          user: {
            id: user.id,
            email: user.email,
            displayName: user.displayName,
            status: user.status
          }
        });
      } catch (error) {
        if (error instanceof VerificationEmailDeliveryError) {
          request.log.error(
            'Registration created but verification email delivery failed'
          );

          return reply.code(503).send({
            status: 'error',
            message: 'Verification email delivery is temporarily unavailable'
          });
        }

        if (error instanceof DuplicateEmailError) {
          return reply.code(409).send({
            status: 'error',
            message: 'Registration could not be completed with this email address'
          });
        }

        if (
          error instanceof Error &&
          (
            error.message === 'Invalid registration data' ||
            error.message === 'Email, display name and password are required' ||
            error.message === 'Invalid email address' ||
            error.message === 'Display name must contain 2–100 characters' ||
            error.message === 'Password must contain 12–128 characters'
          )
        ) {
          return reply.code(400).send({
            status: 'error',
            message: error.message
          });
        }

        request.log.error(error, 'Registration failed');

        return reply.code(503).send({
          status: 'error',
          message: 'Registration temporarily unavailable'
        });
      }
    }
  );
}

const host = process.env.HOST ?? '127.0.0.1';
const port = Number(process.env.PORT ?? 3100);

async function start() {
  try {
    await configureServer();
    await app.listen({ host, port });
  } catch (error) {
    app.log.error(error);
    process.exit(1);
  }
}

void start();
