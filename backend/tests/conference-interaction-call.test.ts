import assert from 'node:assert/strict';
import test from 'node:test';

import {
  calculateJudgingTotal,
  validateJudgingResponse,
  validateVoteResponse,
  ConferenceInteractionError,
  type JudgingExercise,
  type VoteExercise
} from '../src/conference-interaction-service';
import {
  transitionConferenceCall,
  ConferenceCallSessionError
} from '../src/conference-call-session-service';

test('single-choice and multiple-choice vote submissions are validated', () => {
  const single: VoteExercise = {
    id: '10000000-0000-4000-8000-000000000001',
    kind: 'vote',
    responseMode: 'single_choice',
    anonymityMode: 'named',
    choices: ['A', 'B'],
    eligibleAdmissionIds: ['20000000-0000-4000-8000-000000000001']
  };

  assert.doesNotThrow(() => validateVoteResponse(single, {
    exerciseId: single.id,
    admissionId: single.eligibleAdmissionIds[0]!,
    choices: ['A']
  }));
  assert.throws(
    () => validateVoteResponse(single, {
      exerciseId: single.id,
      admissionId: single.eligibleAdmissionIds[0]!,
      choices: ['A', 'B']
    }),
    ConferenceInteractionError
  );
  assert.throws(
    () => validateVoteResponse(single, {
      exerciseId: single.id,
      admissionId: '30000000-0000-4000-8000-000000000001',
      choices: ['A']
    }),
    ConferenceInteractionError
  );
});

test('judging score ranges and weighted totals are validated', () => {
  const judging: JudgingExercise = {
    id: '40000000-0000-4000-8000-000000000001',
    kind: 'judging',
    responseMode: 'score',
    eligibleAdmissionIds: ['50000000-0000-4000-8000-000000000001'],
    criteria: [
      { id: 'a', title: 'Presentation', minimum: 0, maximum: 10, weight: 60 },
      { id: 'b', title: 'Content', minimum: 1, maximum: 5, weight: 40 }
    ]
  };
  const response = {
    exerciseId: judging.id,
    admissionId: judging.eligibleAdmissionIds[0]!,
    scores: [
      { criterionId: 'a', value: 8 },
      { criterionId: 'b', value: 4 }
    ]
  };

  assert.doesNotThrow(() => validateJudgingResponse(judging, response));
  assert.equal(calculateJudgingTotal(judging, response), 78);

  assert.throws(
    () => validateJudgingResponse(judging, {
      ...response,
      scores: [{ criterionId: 'a', value: 11 }, { criterionId: 'b', value: 4 }]
    }),
    ConferenceInteractionError
  );
});

test('call session transitions preserve participant and lifecycle rules', () => {
  const call = {
    id: '60000000-0000-4000-8000-000000000001',
    callerId: '70000000-0000-4000-8000-000000000001',
    calleeId: '80000000-0000-4000-8000-000000000001',
    status: 'ringing' as const,
    expiresAt: Date.now() + 30_000
  };

  assert.throws(
    () => transitionConferenceCall(call, 'accept', call.callerId),
    ConferenceCallSessionError
  );
  const accepted = transitionConferenceCall(call, 'accept', call.calleeId);
  assert.equal(accepted.status, 'accepted');
  assert.equal(
    transitionConferenceCall(accepted, 'end', call.callerId).status,
    'ended'
  );
  assert.throws(
    () => transitionConferenceCall(call, 'cancel', call.calleeId),
    ConferenceCallSessionError
  );
});

test('expired calls cannot be accepted by a participant action', () => {
  const call = {
    id: '90000000-0000-4000-8000-000000000001',
    callerId: '90000000-0000-4000-8000-000000000002',
    calleeId: '90000000-0000-4000-8000-000000000003',
    status: 'ringing' as const,
    expiresAt: 100
  };

  assert.throws(
    () => transitionConferenceCall(call, 'accept', call.calleeId, 100),
    ConferenceCallSessionError
  );
});
