import type { PoolClient } from 'pg';

import { db } from './database';

export type LockClient = {
  query(
    sql: string,
    values?: readonly unknown[]
  ): Promise<{ rows: readonly unknown[] }>;
  release(error?: Error): void;
};

const TV_OUTPUT_LOCK_KEY = 'bcc:conference-tv-output:global';

async function connectLockClient(): Promise<LockClient> {
  const client: PoolClient = await db.connect();
  return {
    async query(sql, values) {
      const result = await client.query(
        sql,
        values ? Array.from(values) : undefined
      );
      return { rows: result.rows };
    },
    release(error) {
      client.release(error);
    }
  };
}

export class ConferenceTvTransitionLockError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string,
    cause?: unknown
  ) {
    super(message, { cause });
    this.name = 'ConferenceTvTransitionLockError';
  }
}

export async function withConferenceTvOutputLock<T>(
  operation: () => Promise<T>,
  connect: () => Promise<LockClient> = connectLockClient
): Promise<T> {
  let client: LockClient;
  try {
    client = await connect();
  } catch (error) {
    throw new ConferenceTvTransitionLockError(
      503,
      'Conference TV transition coordination is unavailable',
      error
    );
  }

  let locked = false;
  let operationError: unknown;

  try {
    let result: { rows: readonly unknown[] };
    try {
      result = await client.query(
        `SELECT pg_try_advisory_lock(
           hashtextextended($1, 0)
         ) AS locked`,
        [TV_OUTPUT_LOCK_KEY]
      );
    } catch (error) {
      throw new ConferenceTvTransitionLockError(
        503,
        'Conference TV transition coordination failed',
        error
      );
    }

    const firstLockRow = result.rows[0];
    locked =
      typeof firstLockRow === 'object' &&
      firstLockRow !== null &&
      'locked' in firstLockRow &&
      firstLockRow.locked === true;

    if (!locked) {
      throw new ConferenceTvTransitionLockError(
        409,
        'Another television output operation is already in progress'
      );
    }

    return await operation();
  } catch (error) {
    operationError = error;
    throw error;
  } finally {
    let unlockError: unknown;

    if (locked) {
      try {
        const result = await client.query(
          `SELECT pg_advisory_unlock(
             hashtextextended($1, 0)
           ) AS unlocked`,
            [TV_OUTPUT_LOCK_KEY]
        );

        const firstUnlockRow = result.rows[0];
        const unlocked =
          typeof firstUnlockRow === 'object' &&
          firstUnlockRow !== null &&
          'unlocked' in firstUnlockRow &&
          firstUnlockRow.unlocked === true;

        if (!unlocked) {
          throw new Error('Conference TV transition lock was not released');
        }
      } catch (error) {
        unlockError = error;
      }
    }

    if (unlockError) {
      const releaseError =
        unlockError instanceof Error
          ? unlockError
          : new Error('Conference TV transition lock release failed');
      client.release(releaseError);

      const coordinationError = new ConferenceTvTransitionLockError(
        503,
        'Conference TV transition lock could not be safely released',
        unlockError
      );

      if (operationError) {
        throw new AggregateError(
          [operationError, coordinationError],
          'Conference TV transition failed and lock release failed'
        );
      }

      throw coordinationError;
    }

    client.release();
  }
}

export async function withConferenceTvTransitionLock<T>(
  roomId: string,
  operation: () => Promise<T>,
  connect: () => Promise<LockClient> = connectLockClient
): Promise<T> {
  if (
    typeof roomId !== 'string' ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(roomId)
  ) {
    throw new ConferenceTvTransitionLockError(
      400,
      'Invalid conference room for transition coordination'
    );
  }

  return withConferenceTvOutputLock(operation, connect);
}
