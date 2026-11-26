import assert from 'node:assert/strict';
import test from 'node:test';
import Fastify from 'fastify';
import cookie from '@fastify/cookie';

import {
  registerConferenceTvControlRoutes
} from '../src/conference-tv-control-routes';
import {
  ConferenceTvTransitionClientError
} from '../src/conference-tv-transition-client';
import { SESSION_COOKIE_NAME } from '../src/session-cookie';

const moderatorId = 'c0e0a68d-14a2-4c36-a7ce-a3d57a4c95ab';
const roomId = 'd0e0a68d-14a2-4c36-a7ce-a3d57a4c95ab';
const sessionId = 'e0e0a68d-14a2-4c36-a7ce-a3d57a4c95ab';
const participantId = 'f0e0a68d-14a2-4c36-a7ce-a3d57a4c95ab';
const transitionId = 'a0e0a68d-14a2-4c36-a7ce-a3d57a4c95ab';
const reporterId = 'reporter-2';

type Transition = {
  roomId: string;
  reporterId: string;
  broadcastSessionId: string;
  participantId: string;
  status: 'pending' | 'committed' | 'cancelled';
  expiresAt: number;
};

async function createHarness() {
  const transitions = new Map<string, Transition>();
  const calls: string[] = [];
  let consent = true;
  let reporterOwned = true;
  let ready = false;
  let activeReporterId = 'reporter-1';
  let prepareCount = 0;
  let commitCount = 0;
  let cancelCount = 0;

  const app = Fastify({ logger: false });
  await app.register(cookie);
  app.decorate('csrfProtection', async () => {});

  registerConferenceTvControlRoutes(app, {
    validateSession: async token =>
      token === 'valid-session'
        ? { user: { id: moderatorId } } as never
        : null,
    authorizeControl: async input => {
      const request = input as {
        action: string;
        roomId: string;
        moderatorId: string;
      };
      calls.push(`authorize:${request.action}`);

      if (request.moderatorId !== moderatorId || request.roomId !== roomId) {
        throw new Error('Conference authorization failed');
      }

      if (
        !consent &&
        request.action !== 'stop-live' &&
        request.action !== 'cancel-switch'
      ) {
        throw new Error('Consent is required');
      }

      return {
        success: true,
        action: request.action as never,
        roomId: request.roomId,
        message: 'authorized'
      };
    },
    verifyParticipant: async (
      userId,
      context
    ) => {
      calls.push('verify-participant');
      if (
        userId !== moderatorId ||
        context.roomId !== roomId ||
        context.broadcastSessionId !== sessionId ||
        context.participantId !== participantId ||
        ![reporterId, 'reporter-3'].includes(context.reporterId) ||
        !consent ||
        !reporterOwned
      ) {
        throw new Error('Participant or reporter authorization failed');
      }
      return { ...context, verified: true };
    },
    verifyReporter: async (targetRoomId, targetReporterId) => {
      calls.push('verify-reporter');
      return reporterOwned &&
        targetRoomId === roomId &&
        [reporterId, 'reporter-3'].includes(targetReporterId);
    },
    prepareTransition: async (
      targetRoomId,
      targetReporterId,
      broadcastSessionId,
      targetParticipantId
    ) => {
      calls.push('prepare');
      prepareCount += 1;
      const existing = Array.from(transitions.entries()).find(
        ([, value]) => value.roomId === targetRoomId &&
          value.status === 'pending'
      );

      if (existing) {
        const [existingId, value] = existing;
        if (
          value.reporterId === targetReporterId &&
          value.broadcastSessionId === broadcastSessionId &&
          value.participantId === targetParticipantId
        ) {
          return transitionResponse(
            'prepare-switch',
            existingId,
            targetRoomId,
            targetReporterId,
            false,
            'pending'
          );
        }
        throw new ConferenceTvTransitionClientError(
          409,
          'A different transition is already pending'
        );
      }

      transitions.set(transitionId, {
        roomId: targetRoomId,
        reporterId: targetReporterId,
        broadcastSessionId,
        participantId: targetParticipantId,
        status: 'pending',
        expiresAt: Date.now() + 30_000
      });

      return transitionResponse(
        'prepare-switch',
        transitionId,
        targetRoomId,
        targetReporterId,
        false,
        'pending'
      );
    },
    commitTransition: async (
      targetRoomId,
      targetReporterId,
      broadcastSessionId,
      targetParticipantId,
      targetTransitionId
    ) => {
      calls.push('commit');
      const state = transitions.get(targetTransitionId);

      if (
        !state ||
        state.roomId !== targetRoomId ||
        state.reporterId !== targetReporterId ||
        state.broadcastSessionId !== broadcastSessionId ||
        state.participantId !== targetParticipantId ||
        state.status === 'cancelled' ||
        state.expiresAt <= Date.now() ||
        !ready
      ) {
        throw new ConferenceTvTransitionClientError(
          409,
          'Transition is not ready or is no longer active'
        );
      }

      if (state.status === 'committed') {
        return transitionResponse(
          'commit-switch',
          targetTransitionId,
          targetRoomId,
          targetReporterId,
          true,
          'committed'
        );
      }

      state.status = 'committed';
      activeReporterId = targetReporterId;
      commitCount += 1;

      return transitionResponse(
        'commit-switch',
        targetTransitionId,
        targetRoomId,
        targetReporterId,
        true,
        'committed'
      );
    },
    cancelTransition: async (
      targetRoomId,
      targetReporterId,
      targetTransitionId
    ) => {
      calls.push('cancel');
      const state = transitions.get(targetTransitionId);

      if (
        !state ||
        state.roomId !== targetRoomId ||
        state.reporterId !== targetReporterId ||
        state.status === 'cancelled' ||
        state.status === 'committed' ||
        state.expiresAt <= Date.now()
      ) {
        throw new ConferenceTvTransitionClientError(
          409,
          'Transition is no longer cancellable'
        );
      }

      state.status = 'cancelled';
      cancelCount += 1;

      return transitionResponse(
        'cancel-switch',
        targetTransitionId,
        targetRoomId,
        targetReporterId,
        false,
        'cancelled'
      );
    },
    executeSwitch: async (
      _roomId,
      targetReporterId,
      action,
      _broadcastSessionId,
      _participantId
    ) => {
      calls.push(`switch:${action}`);
      activeReporterId =
        action === 'take-live' ? targetReporterId : '';
      return {
        success: true,
        switchingExecuted: action === 'take-live',
        action,
        reporterId: targetReporterId
      };
    },
    withRoomLock: async (_roomId, operation) => operation()
  });

  await app.ready();

  const send = async (payload: Record<string, unknown>, authenticated = true) =>
    app.inject({
      method: 'POST',
      url: `/api/v1/conferences/${roomId}/tv-control`,
      headers: authenticated
        ? { cookie: `${SESSION_COOKIE_NAME}=valid-session` }
        : {},
      payload
    });

  return {
    app,
    send,
    calls,
    transitions,
    setConsent(value: boolean) {
      consent = value;
    },
    setReporterOwned(value: boolean) {
      reporterOwned = value;
    },
    setReady(value: boolean) {
      ready = value;
    },
    setExpired(id: string) {
      const state = transitions.get(id);
      if (state) state.expiresAt = Date.now() - 1;
    },
    get activeReporterId() {
      return activeReporterId;
    },
    get prepareCount() {
      return prepareCount;
    },
    get commitCount() {
      return commitCount;
    },
    get cancelCount() {
      return cancelCount;
    }
  };
}

function transitionResponse(
  action: 'prepare-switch' | 'commit-switch' | 'cancel-switch',
  id: string,
  targetRoomId: string,
  targetReporterId: string,
  switchingExecuted: boolean,
  transitionStatus: 'pending' | 'committed' | 'cancelled'
) {
  return {
    success: true as const,
    switchingExecuted,
    action,
    roomId: targetRoomId,
    reporterId: targetReporterId,
    transitionId: id,
    transitionStatus
  };
}

function preparePayload() {
  return {
    action: 'prepare-switch',
    reporterId,
    broadcastSessionId: sessionId,
    participantId
  };
}

function commitPayload(id = transitionId) {
  return {
    action: 'commit-switch',
    reporterId,
    broadcastSessionId: sessionId,
    participantId,
    transitionId: id
  };
}

function cancelPayload(id = transitionId) {
  return {
    action: 'cancel-switch',
    reporterId,
    transitionId: id
  };
}

test('TV control route requires a session and conference authorization', async t => {
  const harness = await createHarness();
  t.after(() => harness.app.close());

  const unauthenticated = await harness.send(preparePayload(), false);
  assert.equal(unauthenticated.statusCode, 401);
  assert.equal(harness.calls.length, 0);

  harness.setReporterOwned(false);
  const unauthorized = await harness.send(preparePayload());
  assert.equal(unauthorized.statusCode, 403);
  assert.equal(harness.prepareCount, 0);
});

test('prepare and commit revalidate participant authorization and preserve active source until commit', async t => {
  const harness = await createHarness();
  t.after(() => harness.app.close());

  const prepared = await harness.send(preparePayload());
  assert.equal(prepared.statusCode, 200);
  assert.equal(harness.activeReporterId, 'reporter-1');
  assert.equal(harness.calls.filter(call => call === 'verify-participant').length, 1);

  const notReady = await harness.send(commitPayload());
  assert.equal(notReady.statusCode, 409);
  assert.equal(harness.activeReporterId, 'reporter-1');

  harness.setReady(true);
  const committed = await harness.send(commitPayload());
  assert.equal(committed.statusCode, 200);
  assert.equal(harness.activeReporterId, reporterId);
  assert.equal(harness.commitCount, 1);

  const duplicate = await harness.send(commitPayload());
  assert.equal(duplicate.statusCode, 200);
  assert.equal(harness.commitCount, 1);
});

test('commit rejects expired or cross-room transitions without changing programme source', async t => {
  const harness = await createHarness();
  t.after(() => harness.app.close());

  const prepared = await harness.send(preparePayload());
  assert.equal(prepared.statusCode, 200);

  harness.setReady(true);
  harness.setExpired(transitionId);
  const expired = await harness.send(commitPayload());
  assert.equal(expired.statusCode, 409);
  assert.equal(harness.activeReporterId, 'reporter-1');

  const wrongRoom = await harness.app.inject({
    method: 'POST',
    url: `/api/v1/conferences/${sessionId}/tv-control`,
    headers: { cookie: `${SESSION_COOKIE_NAME}=valid-session` },
    payload: commitPayload()
  });
  assert.equal(wrongRoom.statusCode, 403);
  assert.equal(harness.activeReporterId, 'reporter-1');
});

test('cancel remains available after consent withdrawal but verifies reporter ownership', async t => {
  const harness = await createHarness();
  t.after(() => harness.app.close());

  const prepared = await harness.send(preparePayload());
  assert.equal(prepared.statusCode, 200);

  const participantVerificationCount =
    harness.calls.filter(call => call === 'verify-participant').length;
  harness.setConsent(false);
  const cancelled = await harness.send(cancelPayload());
  assert.equal(cancelled.statusCode, 200);
  assert.equal(harness.cancelCount, 1);
  assert.equal(
    harness.calls.filter(call => call === 'verify-participant').length,
    participantVerificationCount
  );

  harness.setReporterOwned(false);
  const unauthorizedCancel = await harness.send(cancelPayload());
  assert.equal(unauthorizedCancel.statusCode, 403);

  harness.setReporterOwned(true);
  const duplicate = await harness.send(cancelPayload());
  assert.equal(duplicate.statusCode, 409);
  assert.equal(harness.cancelCount, 1);
  assert.equal(harness.activeReporterId, 'reporter-1');

  const next = await harness.send(preparePayload());
  assert.equal(next.statusCode, 403);
});

test('concurrent different replacements are rejected while one is pending', async t => {
  const harness = await createHarness();
  t.after(() => harness.app.close());

  assert.equal((await harness.send(preparePayload())).statusCode, 200);
  const competing = await harness.send({
    ...preparePayload(),
    reporterId: 'reporter-3'
  });
  assert.equal(competing.statusCode, 409);
  assert.equal(harness.prepareCount, 2);
  assert.equal(harness.activeReporterId, 'reporter-1');
});
