import assert from 'node:assert/strict';
import test from 'node:test';

import {
  withConferenceDatabaseContext,
  type ConferenceContextClient
} from '../src/conference-db-context';

function createClient(
  failOn?: string
): {
  client: ConferenceContextClient;
  statements: Array<{ text: string; values?: string[] }>;
} {
  const statements: Array<{ text: string; values?: string[] }> = [];
  const client: ConferenceContextClient = {
    async query(text, values) {
      statements.push({ text, values });
      if (text === failOn) {
        throw new Error('test database failure');
      }
      return { rows: [] };
    }
  };

  return { client, statements };
}

test('conference identity is scoped to one transaction and committed', async () => {
  const { client, statements } = createClient();
  const admissionId = 'c0e0a68d-14a2-4c36-a7ce-a3d57a4c95ab';
  const userId = 'd0e0a68d-14a2-4c36-a7ce-a3d57a4c95ab';

  const result = await withConferenceDatabaseContext(
    client,
    { admissionId, userId },
    async () => 'complete'
  );

  assert.equal(result, 'complete');
  assert.equal(statements[0]?.text, 'BEGIN');
  assert.match(statements[1]?.text ?? '', /set_config/);
  assert.deepEqual(statements[1]?.values, [admissionId, userId]);
  assert.equal(statements[2]?.text, 'COMMIT');
});

test('conference transaction rolls back and preserves the original error', async () => {
  const { client, statements } = createClient();
  const failure = new Error('operation failed');

  await assert.rejects(
    withConferenceDatabaseContext(
      client,
      {
        admissionId: null,
        userId: 'd0e0a68d-14a2-4c36-a7ce-a3d57a4c95ab'
      },
      async () => {
        throw failure;
      }
    ),
    error => error === failure
  );

  assert.equal(statements.at(-1)?.text, 'ROLLBACK');
});

test('invalid or absent conference identity fails before opening a transaction', async () => {
  const { client, statements } = createClient();

  await assert.rejects(
    withConferenceDatabaseContext(
      client,
      { admissionId: null, userId: null },
      async () => undefined
    ),
    TypeError
  );

  await assert.rejects(
    withConferenceDatabaseContext(
      client,
      { admissionId: 'not-a-uuid', userId: null },
      async () => undefined
    ),
    TypeError
  );

  assert.deepEqual(statements, []);
});
