import assert from 'node:assert/strict';
import test from 'node:test';

import {
  ConferenceTvTransitionClientError,
  requestConferenceTvTransition
} from '../src/conference-tv-transition-client';

const roomId = 'c0e0a68d-14a2-4c36-a7ce-a3d57a4c95ab';
const sessionId = 'd0e0a68d-14a2-4c36-a7ce-a3d57a4c95ab';
const participantId = 'e0e0a68d-14a2-4c36-a7ce-a3d57a4c95ab';
const transitionId = 'f0e0a68d-14a2-4c36-a7ce-a3d57a4c95ab';
const reporterId = 'reporter-12';
const secret = 'test-secret-with-at-least-32-bytes-long';
const baseUrl = 'http://bridecity-tv-conference-dev-585o:3205';

function response(
  action: 'prepare-switch' | 'commit-switch' | 'cancel-switch',
  status: 'pending' | 'committed' | 'cancelled',
  id = transitionId
): Response {
  return new Response(JSON.stringify({
    success: true,
    switchingExecuted: action === 'commit-switch',
    action,
    roomId,
    reporterId,
    transitionId: id,
    status
  }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' }
  });
}

test('prepares a replacement without executing a switch', async () => {
  let requestUrl = '';
  let requestInit: RequestInit | undefined;

  const result = await requestConferenceTvTransition({
    action: 'prepare-switch',
    roomId,
    reporterId,
    broadcastSessionId: sessionId,
    participantId
  }, {
    baseUrl,
    secret,
    fetcher: async (input, init) => {
      requestUrl = String(input);
      requestInit = init;
      return response('prepare-switch', 'pending');
    }
  });

  assert.equal(
    requestUrl,
    `${baseUrl}/internal/conference-tv/control`
  );
  assert.equal(requestInit?.method, 'POST');
  assert.equal(
    new Headers(requestInit?.headers).get('x-conference-tv-secret'),
    secret
  );
  assert.deepEqual(JSON.parse(String(requestInit?.body)), {
    action: 'prepare-switch',
    roomId,
    reporterId,
    broadcastSessionId: sessionId,
    participantId
  });
  assert.equal(result.switchingExecuted, false);
  assert.equal(result.transitionStatus, 'pending');
  assert.equal(result.transitionId, transitionId);
});

test('commits and cancels only the matching staged transition', async () => {
  const committed = await requestConferenceTvTransition({
    action: 'commit-switch',
    roomId,
    reporterId,
    broadcastSessionId: sessionId,
    participantId,
    transitionId
  }, {
    baseUrl,
    secret,
    fetcher: async () => response('commit-switch', 'committed')
  });

  assert.equal(committed.switchingExecuted, true);
  assert.equal(committed.transitionStatus, 'committed');

  const cancelled = await requestConferenceTvTransition({
    action: 'cancel-switch',
    roomId,
    reporterId,
    transitionId
  }, {
    baseUrl,
    secret,
    fetcher: async () => response('cancel-switch', 'cancelled')
  });

  assert.equal(cancelled.switchingExecuted, false);
  assert.equal(cancelled.transitionStatus, 'cancelled');
});

test('rejects mismatched transition IDs and unapproved destinations', async () => {
  await assert.rejects(
    requestConferenceTvTransition({
      action: 'commit-switch',
      roomId,
      reporterId,
      transitionId
    }, {
      baseUrl,
      secret,
      fetcher: async () =>
        response(
          'commit-switch',
          'committed',
          'a0e0a68d-14a2-4c36-a7ce-a3d57a4c95ab'
        )
    }),
    (error: unknown) =>
      error instanceof ConferenceTvTransitionClientError &&
      error.statusCode === 502
  );

  await assert.rejects(
    requestConferenceTvTransition({
      action: 'prepare-switch',
      roomId,
      reporterId,
      broadcastSessionId: sessionId,
      participantId
    }, {
      baseUrl: 'https://unexpected.example',
      secret,
      fetcher: async () => {
        throw new Error('Unapproved destination must not be contacted');
      }
    }),
    (error: unknown) =>
      error instanceof ConferenceTvTransitionClientError &&
      error.statusCode === 503
  );
});

test('marks a lost transition response as uncertain without retrying', async () => {
  let requestCount = 0;

  await assert.rejects(
    requestConferenceTvTransition({
      action: 'commit-switch',
      roomId,
      reporterId,
      broadcastSessionId: sessionId,
      participantId,
      transitionId
    }, {
      baseUrl,
      secret,
      fetcher: async () => {
        requestCount += 1;
        throw new Error('simulated network timeout');
      }
    }),
    (error: unknown) =>
      error instanceof ConferenceTvTransitionClientError &&
      error.statusCode === 503 &&
      error.outcomeUnknown === true
  );

  assert.equal(requestCount, 1);
});
