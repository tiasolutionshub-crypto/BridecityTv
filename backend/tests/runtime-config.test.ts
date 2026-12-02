import assert from 'node:assert/strict';
import test from 'node:test';

import {
  ConferenceLifecycleConfigurationError,
  DatabaseConfigurationError,
  requireConferenceLifecycleDisabled,
  validateDatabaseConfiguration
} from '../src/shared/runtime-config';

test('database configuration reports missing names without values', () => {
  assert.throws(
    () => validateDatabaseConfiguration({
      DB_HOST: '127.0.0.1',
      DB_PORT: '5432'
    }),
    error =>
      error instanceof DatabaseConfigurationError &&
      error.message.includes('DB_NAME') &&
      error.message.includes('DB_USER') &&
      error.message.includes('DB_PASSWORD') &&
      !error.message.includes('secret')
  );
});

test('database port must be a valid TCP port', () => {
  assert.throws(
    () => validateDatabaseConfiguration({
      DB_HOST: '127.0.0.1',
      DB_PORT: 'not-a-port',
      DB_NAME: 'bridecity_connect_v2_dev',
      DB_USER: 'bcc_app',
      DB_PASSWORD: 'redacted-test-value'
    }),
    DatabaseConfigurationError
  );
});

test('conference lifecycle startup policy must remain explicitly disabled', () => {
  assert.throws(
    () => requireConferenceLifecycleDisabled({}),
    ConferenceLifecycleConfigurationError
  );
  assert.doesNotThrow(
    () => requireConferenceLifecycleDisabled({
      BCC_DISABLE_CONFERENCE_LIFECYCLE: 'true'
    })
  );
});
