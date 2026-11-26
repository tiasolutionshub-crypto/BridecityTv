import assert from 'node:assert/strict';
import test from 'node:test';

import {
  canTransitionProgrammeStatus
} from '../src/programme-lifecycle-service';

test('programme lifecycle allows only the approved transitions', () => {
  assert.equal(canTransitionProgrammeStatus('draft', 'cancelled'), true);
  assert.equal(canTransitionProgrammeStatus('published', 'suspended'), true);
  assert.equal(canTransitionProgrammeStatus('published', 'cancelled'), true);
  assert.equal(canTransitionProgrammeStatus('published', 'completed'), true);
  assert.equal(canTransitionProgrammeStatus('suspended', 'published'), true);
  assert.equal(canTransitionProgrammeStatus('suspended', 'cancelled'), true);

  assert.equal(canTransitionProgrammeStatus('draft', 'published'), false);
  assert.equal(canTransitionProgrammeStatus('completed', 'published'), false);
  assert.equal(canTransitionProgrammeStatus('cancelled', 'draft'), false);
  assert.equal(canTransitionProgrammeStatus('unexpected', 'published'), false);
});
