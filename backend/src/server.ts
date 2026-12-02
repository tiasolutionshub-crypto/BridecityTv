import { registerAdminAuditRoutes } from './features/admin/admin-audit-routes';
import { registerModeratorApplicationRoutes } from './features/moderator/moderator-application-routes';
import { registerAdminAccountRoutes } from './features/admin/admin-account-routes';
import { registerAdminRoleRoutes } from './features/admin/admin-role-routes';
import { registerAdminRoutes } from './features/admin/admin-routes';
import { registerConferenceTvSessionDiscoveryRoutes } from './features/conference/conference-tv-session-discovery-routes';
import { registerConferenceParticipantTvConsentRoutes } from './features/conference/conference-participant-tv-consent-routes';
import { registerConferenceParticipantTvSelectionRoutes } from './features/conference/conference-participant-tv-selection-routes';
import { synchronizeConferenceLifecycle } from './features/conference/conference-auto-lifecycle';
import { registerConferenceJoinRoutes } from './features/conference/conference-join-routes';
import { registerConferenceGroupMessageRoutes } from './features/conference/conference-group-message-routes';
import { registerConferenceInteractionRoutes } from './features/conference/conference-interaction-routes';
import { registerConferenceCallRoutes } from './features/conference/conference-call-routes';
import { registerMediaLibraryRoutes } from './features/media/media-library-routes';
import { registerConferenceLifecycleRoutes } from './features/conference/conference-lifecycle-routes';
import { registerConferenceModerationRoutes } from './features/conference/conference-moderation-routes';
import { registerConferenceAdmissionRoutes } from './features/conference/conference-admission-routes';
import { registerConferenceGuestAdmissionRoutes } from './features/conference/conference-guest-admission-routes';
import { registerProgrammePublicationRoute } from './features/programme/programme-publish-routes';
import { registerProgrammeDraftListRoute } from './features/programme/programme-draft-list-routes';
import { registerProgrammeMineRoute } from './features/programme/programme-mine-routes';
import { registerProgrammeLifecycleRoutes } from './features/programme/programme-lifecycle-routes';
import { registerProgrammeScheduleRoutes } from './features/programme/programme-schedule-routes';
import 'dotenv/config';
import Fastify from 'fastify';
import { readFile } from 'node:fs/promises';
import rateLimit from '@fastify/rate-limit';
import cookie from '@fastify/cookie';
import csrfProtection from '@fastify/csrf-protection';
import multipart from '@fastify/multipart';
import {
  SESSION_COOKIE_NAME,
  SESSION_COOKIE_OPTIONS,
  SESSION_COOKIE_CLEAR_OPTIONS
} from './features/auth/session-cookie';
import { checkDatabaseConnection, db } from './shared/database';
import {
  requireConferenceLifecycleDisabled,
  validateDatabaseConfiguration
} from './shared/runtime-config';
import { DuplicateEmailError } from './features/auth/register-user';
import { verifyEmailToken } from './features/auth/email-verification';
import { resendVerificationEmail } from './features/auth/verification-resend-service';
import { loginUser, InvalidLoginError } from './features/auth/login-service';
import { validateSession, revokeSession } from './features/auth/session-service';
import {
  registerAndSendVerification,
  VerificationEmailDeliveryError
} from './features/auth/registration-service';

import {
  createPasswordResetRequest,
  resetPassword,
  InvalidPasswordResetError,
  InvalidNewPasswordError
} from './features/auth/password-recovery';
import { emailDelivery } from './features/auth/email-delivery';
import { registerProgrammeCreationRoute } from './features/programme/programme-routes';
import { registerProgrammeEditingRoute } from './features/programme/programme-edit-routes';
import { registerConferencePermissionRoute } from './features/conference/conference-permission-routes';
import { registerConferenceListRoute } from './features/conference/conference-list-routes';
import { registerLiveKitConferenceRoutes } from './features/conference/livekit-conference-routes';
import { registerConferenceTvConsentRoutes } from './features/conference/conference-tv-consent-routes';
import { registerConferenceTvControlRoutes } from './features/conference/conference-tv-control-routes';
import { registerConferenceTvConnectionVerificationRoutes } from './features/conference/conference-tv-connection-verification-routes';
import { registerTvDirectorStateRoutes } from './features/conference/tv-director-state-routes';
import { registerConferenceTvSessionPreparationRoutes } from './features/conference/conference-tv-session-preparation-routes';
import { registerInvitationRoutes } from './features/invitation/invitation-routes';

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
  await app.register(csrfProtection, {
    cookieOpts: {
      signed: false,
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production' || process.env.BCC_COOKIE_SECURE === 'true',
      sameSite: 'lax',
      path: process.env.BCC_CSRF_COOKIE_PATH || '/'
    },
    cookieKey:
      process.env.BCC_CSRF_COOKIE_NAME || '_csrf'
  });
  await app.register(multipart, {
    limits: {
      fileSize: 2 * 1024 * 1024 * 1024,
      files: 1,
      fields: 20
    }
  });

  await app.register(rateLimit, {
    global: false,
    max: 5,
    timeWindow: '15 minutes'
  });

  registerAdminRoutes(app);
  registerAdminRoleRoutes(app);
  registerAdminAccountRoutes(app);
  registerModeratorApplicationRoutes(app);
  registerAdminAuditRoutes(app);
  registerProgrammeCreationRoute(app);
  registerProgrammeDraftListRoute(app);
  registerProgrammeMineRoute(app);
  registerProgrammeLifecycleRoutes(app);
  registerProgrammeScheduleRoutes(app);
  registerProgrammeEditingRoute(app);
  registerProgrammePublicationRoute(app);
  registerConferencePermissionRoute(app);
  registerConferenceAdmissionRoutes(app);
  registerConferenceGuestAdmissionRoutes(app);
  registerConferenceModerationRoutes(app);
  registerConferenceLifecycleRoutes(app);
  registerConferenceJoinRoutes(app);
  registerConferenceGroupMessageRoutes(app);
  registerConferenceInteractionRoutes(app);
  registerConferenceCallRoutes(app);
  registerMediaLibraryRoutes(app);
  registerConferenceListRoute(app);
  registerLiveKitConferenceRoutes(app);
  registerConferenceTvConsentRoutes(app);
  registerConferenceParticipantTvConsentRoutes(app);
  registerConferenceParticipantTvSelectionRoutes(app);
  registerConferenceTvControlRoutes(app);
  registerConferenceTvConnectionVerificationRoutes(app);
  registerTvDirectorStateRoutes(app);
  registerConferenceTvSessionPreparationRoutes(app);
  registerConferenceTvSessionDiscoveryRoutes(app);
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
      await checkDatabaseConnection();

      return {
        status: 'ok',
        service: 'bride-city-connect-v2'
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
    reply.header('Cache-Control', 'no-store');

    try {
      const sessionToken =
        request.cookies[SESSION_COOKIE_NAME];

      const session = sessionToken
        ? await validateSession(sessionToken)
        : null;

      const userId = session?.user.id ?? null;

      const result = await db.query(
        `SELECT
           p.id,
           p.title,
           p.description,
           p.category,
           p.starts_at,
           p.ends_at,
           p.timezone,
           p.capacity,
           p.access_policy,
           p.admission_policy
         FROM public.programmes AS p
         WHERE p.status = 'published'
           AND (
             p.visibility = 'public'
             OR (
               $1::uuid IS NOT NULL
               AND EXISTS (
                 SELECT 1
                 FROM public.invitations AS i
                 WHERE i.programme_id = p.id
                   AND i.intended_user_id = $1::uuid
                   AND i.status = 'accepted'
                   AND i.accepted_at IS NOT NULL
               )
             )
           )
         ORDER BY p.starts_at ASC, p.id ASC
         LIMIT 100`,
        [userId]
      );

      return {
        programmes: result.rows,
        count: result.rowCount
      };
    } catch (error) {
      request.log.error(
        { err: error },
        'Programme listing failed'
      );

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
    '/api/v1/auth/resend-verification',
    {
      config: {
        rateLimit: {
          max: 3,
          timeWindow: '15 minutes'
        }
      }
    },
    async (request, reply) => {
      try {
        await resendVerificationEmail(request.body);
      } catch (error) {
        request.log.error(
          {
            errorName:
              error instanceof Error ? error.name : 'UnknownError'
          },
          'Verification resend processing failed'
        );
      }

      return reply.code(202).send({
        status: 'success',
        message:
          'If this address has an eligible pending account, ' +
          'a verification email will be sent.'
      });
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
            error.message === 'Password must contain 8–128 characters'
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
  let poolCloseHookRegistered = false;
  try {
    validateDatabaseConfiguration();
    requireConferenceLifecycleDisabled();
    await configureServer();
    app.addHook('onClose', async () => {
      await db.end();
    });
    poolCloseHookRegistered = true;
    let lifecycleRunning = false;

    const synchronize = async () => {
      if (lifecycleRunning) return;

      lifecycleRunning = true;

      try {
        const result = await synchronizeConferenceLifecycle();

        if (result.opened > 0 || result.ended > 0) {
          app.log.info(
            result,
            'Automatic conference lifecycle synchronized'
          );
        }
      } catch (error) {
        app.log.error(
          error,
          'Automatic conference lifecycle synchronization failed'
        );
      } finally {
        lifecycleRunning = false;
      }
    };

    const lifecycleDisabled =
      process.env.BCC_DISABLE_CONFERENCE_LIFECYCLE === 'true';

    if (!lifecycleDisabled) {
      const lifecycleTimer = setInterval(
        () => { void synchronize(); },
        30000
      );

      lifecycleTimer.unref();

      app.addHook('onClose', async () => {
        clearInterval(lifecycleTimer);
      });
    }

    await app.listen({ host, port });

    let shuttingDown = false;
    const shutdown = async (signal: NodeJS.Signals) => {
      if (shuttingDown) return;
      shuttingDown = true;
      app.log.info({ signal }, 'Backend graceful shutdown started');
      try {
        await app.close();
      } catch (error) {
        app.log.error(error, 'Backend graceful shutdown failed');
        process.exitCode = 1;
      }
    };
    process.once('SIGINT', () => { void shutdown('SIGINT'); });
    process.once('SIGTERM', () => { void shutdown('SIGTERM'); });

    if (!lifecycleDisabled) {
      await synchronize();
    }
  } catch (error) {
    app.log.error(error);
    try {
      await app.close();
    } catch (closeError) {
      app.log.error(closeError, 'Backend startup cleanup failed');
    }
    if (!poolCloseHookRegistered) await db.end();
    process.exitCode = 1;
  }
}

void start();
