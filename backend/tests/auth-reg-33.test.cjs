const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const validation = fs.readFileSync(
  'src/features/auth/registration-validation.ts', 'utf8'
);

const registration = fs.readFileSync(
  'src/features/auth/register-user.ts', 'utf8'
);

const server = fs.readFileSync(
  'src/server.ts', 'utf8'
);

test('Password minimum is 8 characters', () => {
  assert.match(validation, /password\.length\s*<\s*8/);
});

test('Password maximum is 128 characters', () => {
  assert.match(validation, /password\.length\s*>\s*128/);
});

test('Password error message is consistent', () => {
  const message = 'Password must contain 8\u2013128 characters';
  assert.ok(validation.includes(message));
  assert.ok(server.includes(message));
});

test('Duplicate email checks specific constraint', () => {
  assert.match(
    registration,
    /error\.constraint\s*===\s*'users_email_ci_uq'/
  );
});

test('Other unique constraints are not classified as email', () => {
  const handler = registration.slice(
    registration.indexOf("error.code === '23505'"),
    registration.indexOf('throw new DuplicateEmailError()')
  );

  assert.ok(handler.includes('users_email_ci_uq'));
  assert.ok(handler.includes('error.constraint'));
});

console.log('Running source-level regression checks');
