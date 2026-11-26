import assert from 'node:assert/strict';
import test from 'node:test';

import {
  ConferenceTvTransitionLockError,
  withConferenceTvOutputLock,
  withConferenceTvTransitionLock
} from '../src/conference-tv-transition-lock';
import type { LockClient } from '../src/conference-tv-transition-lock';

const roomId = 'c0e0a68d-14a2-4c36-a7ce-a3d57a4c95ab';
const anotherRoomId = 'd0e0a68d-14a2-4c36-a7ce-a3d57a4c95ab';

function createLockProvider() {
  const held = new Set<string>();
  const released: string[] = [];

  const connect = async (): Promise<LockClient> => ({
    async query(
      sql: string,
      values: readonly unknown[] = []
    ): Promise<{ rows: readonly unknown[] }> {
      const key = String(values[0]);
      if (sql.includes('pg_try_advisory_lock')) {
        const acquired = !held.has(key);
        if (acquired) held.add(key);
        return { rows: [{ locked: acquired }] };
      }

      const unlocked = held.delete(key);
      return { rows: [{ unlocked }] };
    },
    release() {
      released.push('released');
    }
  });

  return { connect, held, released };
}

test('global TV output lock rejects concurrent switches across conferences', async () => {
  const provider = createLockProvider();
  let signalEntered!: () => void;
  let finishOperation!: () => void;
  const entered = new Promise<void>(resolve => {
    signalEntered = resolve;
  });
  const waiting = new Promise<void>(resolve => {
    finishOperation = resolve;
  });

  const active = withConferenceTvTransitionLock(
    roomId,
    async () => {
      signalEntered();
      await waiting;
      return 'finished';
    },
    provider.connect
  );

  await entered;

  await assert.rejects(
    withConferenceTvTransitionLock(
      anotherRoomId,
      async () => 'must-not-run',
      provider.connect
    ),
    (error: unknown) =>
      error instanceof ConferenceTvTransitionLockError &&
      error.statusCode === 409
  );

  assert.equal(provider.held.size, 1);
  finishOperation();
  assert.equal(await active, 'finished');
  assert.equal(provider.held.size, 0);
  assert.equal(provider.released.length, 2);
  assert.equal(provider.released.length, 2);
});

test('failed transitions release their backend lock for retry', async () => {
  const provider = createLockProvider();

  await assert.rejects(
    withConferenceTvTransitionLock(
      roomId,
      async () => {
        throw new Error('TV service unavailable');
      },
      provider.connect
    ),
    /TV service unavailable/
  );

  assert.equal(provider.held.size, 0);

  const retry = await withConferenceTvTransitionLock(
    roomId,
    async () => 'retry accepted',
    provider.connect
  );

  assert.equal(retry, 'retry accepted');
});

test('failed unlock destroys the database connection and reports coordination failure', async () => {
  let releaseError: Error | undefined;

  await assert.rejects(
    withConferenceTvOutputLock(
      async () => 'completed',
      async () => ({
        async query(sql: string): Promise<{ rows: readonly unknown[] }> {
          if (sql.includes('pg_try_advisory_lock')) {
            return { rows: [{ locked: true }] };
          }
          throw new Error('unlock failed');
        },
        release(error?: Error) {
          releaseError = error;
        }
      })
    ),
    (error: unknown) =>
      error instanceof ConferenceTvTransitionLockError &&
      error.statusCode === 503
  );

  assert.ok(releaseError instanceof Error);
});

test('invalid room IDs are rejected before acquiring a database connection', async () => {
  let connected = false;

  await assert.rejects(
    withConferenceTvTransitionLock(
      'not-a-room',
      async () => undefined,
      async () => {
        connected = true;
        throw new Error('must not connect');
      }
    ),
    (error: unknown) =>
      error instanceof ConferenceTvTransitionLockError &&
      error.statusCode === 400
  );

  assert.equal(connected, false);
});
