import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import test from 'node:test';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  callTvDirectorReporter
} from '../src/tv-director-control-client';

test('Director live mutations use the global TV output lock', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'bcc-tv-control-'));
  const secretFile = join(directory, 'backend-secret');
  const previousServerUrl = process.env.CONFERENCE_TV_SERVER_URL;
  const previousSecretFile =
    process.env.CONFERENCE_TV_BACKEND_SECRET_FILE;
  let lockCalls = 0;
  const actions: string[] = [];

  await writeFile(secretFile, 'test-only-secret-value-that-is-long-enough', {
    mode: 0o600
  });
  process.env.CONFERENCE_TV_SERVER_URL =
    'http://bridecity-tv-conference-dev-585o:3205';
  process.env.CONFERENCE_TV_BACKEND_SECRET_FILE = secretFile;

  const fetcher: typeof fetch = async (_url, init) => {
    const request = JSON.parse(String(init?.body)) as {
      action: string;
      reporterId: string;
    };
    actions.push(request.action);
    return new Response(JSON.stringify({
      status: 'success',
      action: request.action,
      reporterId: request.reporterId
    }), { status: 200 });
  };
  const withOutputLock = async <T>(
    operation: () => Promise<T>
  ): Promise<T> => {
    lockCalls += 1;
    return operation();
  };

  try {
    await callTvDirectorReporter(
      'reporter-1',
      'take-live',
      { fetcher, withOutputLock }
    );
    await callTvDirectorReporter(
      'reporter-1',
      'stop-live',
      { fetcher, withOutputLock }
    );
    await callTvDirectorReporter(
      'reporter-1',
      'call',
      { fetcher, withOutputLock }
    );
    await callTvDirectorReporter(
      'reporter-1',
      'preview',
      { fetcher, withOutputLock }
    );

    assert.deepEqual(actions, [
      'take-live',
      'stop-live',
      'call',
      'preview'
    ]);
    assert.equal(lockCalls, 2);
  } finally {
    if (previousServerUrl === undefined) {
      delete process.env.CONFERENCE_TV_SERVER_URL;
    } else {
      process.env.CONFERENCE_TV_SERVER_URL = previousServerUrl;
    }

    if (previousSecretFile === undefined) {
      delete process.env.CONFERENCE_TV_BACKEND_SECRET_FILE;
    } else {
      process.env.CONFERENCE_TV_BACKEND_SECRET_FILE =
        previousSecretFile;
    }

    await rm(directory, { recursive: true, force: true });
  }
});
