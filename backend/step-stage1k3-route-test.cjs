const assert = require('node:assert/strict');
const Fastify = require('fastify');
const cookie = require('@fastify/cookie');
const csrf = require('@fastify/csrf-protection');
const rateLimit = require('@fastify/rate-limit');

async function main() {
  const app = Fastify({ logger: false });

  try {
    await app.register(cookie);

    await app.register(csrf, {
      cookieOpts: {
        signed: false,
        httpOnly: true,
        secure: false,
        sameSite: 'lax',
        path: '/'
      },
      cookieKey: '_csrf'
    });

    await app.register(rateLimit, {
      global: false,
      max: 5,
      timeWindow: '15 minutes'
    });

    const {
      registerConferenceTvSessionPreparationRoutes
    } = require('./dist/conference-tv-session-preparation-routes.js');

    registerConferenceTvSessionPreparationRoutes(app);

    await app.ready();

    const endpoint =
      '/api/v1/conferences/not-a-valid-uuid/tv-session/prepare';

    const response = await app.inject({
      method: 'POST',
      url: endpoint
    });

    console.log('Missing CSRF response:', response.statusCode);

    assert.equal(
      response.statusCode,
      403,
      'Request without CSRF token must be rejected'
    );

    console.log('PASS: CSRF protection enforced');
    console.log('PASS: Route registered independently');
    console.log('PASS: No HTTP listener started');
  } finally {
    await app.close();
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
