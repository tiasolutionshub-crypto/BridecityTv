const assert = require('node:assert/strict');
const fs = require('node:fs');
const { transformSync } = require('esbuild');
const Module = require('node:module');

const source = fs.readFileSync(
  'src/features/auth/verification-resend-service.ts',
  'utf8'
);

const compiled = transformSync(source, {
  loader: 'ts',
  format: 'cjs',
  target: 'es2020'
}).code;

const events = [];
let scenario = '';
let sent = 0;
let cleaned = 0;
let connected = 0;

const client = {
  async query(sql) {
    const q = String(sql);
    events.push(q.trim().split(/\s+/).slice(0, 3).join(' '));

    if (q.includes('FROM users')) {
      if (scenario === 'unknown') {
        return { rows: [], rowCount: 0 };
      }
      return {
        rows: [{
          id: 'synthetic-user',
          email: 'test@example.test',
          display_name: 'Test User'
        }],
        rowCount: 1
      };
    }

    if (q.includes('FROM auth_tokens')) {
      return {
        rows: [],
        rowCount: scenario === 'cooldown' ? 1 : 0
      };
    }

    return { rows: [], rowCount: 1 };
  },
  release() {
    events.push('RELEASE');
  }
};

const db = {
  async connect() {
    connected++;
    return client;
  },
  async query(sql) {
    if (String(sql).includes('UPDATE auth_tokens')) {
      cleaned++;
    }
    return { rowCount: 1 };
  }
};

const emailDelivery = {
  async sendVerificationEmail() {
    sent++;
    events.push('SMTP');

    if (scenario === 'smtp-failure') {
      throw new Error('Synthetic SMTP failure');
    }
  }
};

const dependencies = {
  './database': { db },
  './email-verification': {
    generateEmailVerificationToken: () => ({
      token: 'synthetic-token',
      tokenHash: 'synthetic-hash',
      expiresAt: new Date(Date.now() + 86400000)
    })
  },
  './email-delivery': { emailDelivery }
};

const filename = '/isolated/verification-resend-service.js';
const mod = new Module(filename, module);

mod.filename = filename;
mod.paths = module.paths;

mod.require = function(name) {
  if (Object.prototype.hasOwnProperty.call(dependencies, name)) {
    return dependencies[name];
  }
  throw new Error('Unexpected dependency: ' + name);
};

mod._compile(compiled, filename);

const resend = mod.exports.resendVerificationEmail;

function reset(name) {
  scenario = name;
  events.length = 0;
  sent = 0;
  cleaned = 0;
  connected = 0;
}

async function run() {
  reset('invalid');
  await resend({ email: 'invalid' });
  assert.equal(connected, 0);
  console.log('PASS: Invalid email rejected before database access');

  reset('unknown');
  await resend({ email: 'unknown@example.test' });
  assert.equal(sent, 0);
  assert.ok(events.some(e => e.startsWith('ROLLBACK')));
  console.log('PASS: Unknown account receives no email');

  reset('cooldown');
  await resend({ email: 'test@example.test' });
  assert.equal(sent, 0);
  assert.ok(events.some(e => e.startsWith('ROLLBACK')));
  console.log('PASS: Cooldown suppresses resend');

  reset('success');
  await resend({ email: 'test@example.test' });
  assert.equal(sent, 1);
  assert.equal(cleaned, 0);

  const commit = events.findIndex(e => e.startsWith('COMMIT'));
  const smtp = events.indexOf('SMTP');

  assert.ok(commit >= 0 && smtp > commit);
  console.log('PASS: Token committed before successful SMTP delivery');

  reset('smtp-failure');

  await assert.rejects(
    resend({ email: 'test@example.test' }),
    /Synthetic SMTP failure/
  );

  assert.equal(sent, 1);
  assert.equal(cleaned, 1);

  console.log('PASS: SMTP failure triggers token cleanup');

  console.log('RESULT: 5/5 behavioral scenarios passed');
}

run().catch(error => {
  console.error('TEST FAILED:', error.message);
  process.exitCode = 1;
});
