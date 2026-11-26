import assert from 'node:assert/strict';
import test from 'node:test';

import {
  InvalidProgrammeInputError,
  validateProgrammeDraft
} from '../src/programme-validation';

function draftWithDates(startsAt: string, endsAt: string) {
  return {
    title: 'Programme validation test',
    startsAt,
    endsAt
  };
}

test('programme scheduling rejects impossible calendar dates', () => {
  assert.throws(
    () => validateProgrammeDraft(draftWithDates(
      '2027-02-31T10:00:00Z',
      '2027-03-01T11:00:00Z'
    )),
    InvalidProgrammeInputError
  );
});

test('programme scheduling accepts leap days and timezone offsets', () => {
  const programme = validateProgrammeDraft(draftWithDates(
    '2028-02-29T10:00:00+01:00',
    '2028-02-29T12:00:00+01:00'
  ));

  assert.equal(programme.startsAt.toISOString(), '2028-02-29T09:00:00.000Z');
  assert.equal(programme.endsAt.toISOString(), '2028-02-29T11:00:00.000Z');
});
