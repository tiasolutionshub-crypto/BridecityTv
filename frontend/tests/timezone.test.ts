import assert from 'node:assert/strict';
import test from 'node:test';

import {
  formatProgrammeDate,
  localInputToProgrammeIso,
  programmeDateToLocalInput,
  resolvedTimezone
} from '../src/conferences/timezone.ts';

test('timezone utility resolves supported and invalid zones', () => {
  assert.equal(resolvedTimezone('Africa/Lagos'), 'Africa/Lagos');
  assert.equal(resolvedTimezone('America/Toronto'), 'America/Toronto');
  assert.equal(resolvedTimezone('UTC'), 'UTC');
  assert.equal(resolvedTimezone('Not/A_Timezone'), 'UTC');
  assert.equal(resolvedTimezone(null), 'UTC');
});

test('Africa/Lagos round trip preserves an instant and date boundary', () => {
  const instant = '2026-11-25T10:30:00.000Z';
  assert.equal(
    programmeDateToLocalInput(instant, 'Africa/Lagos'),
    '2026-11-25T11:30'
  );
  assert.equal(
    localInputToProgrammeIso('2026-11-25T11:30', 'Africa/Lagos').toISOString(),
    instant
  );
});

test('America/Toronto daylight-saving summer and winter offsets round trip', () => {
  assert.equal(
    localInputToProgrammeIso('2026-07-01T12:00', 'America/Toronto').toISOString(),
    '2026-07-01T16:00:00.000Z'
  );
  assert.equal(
    localInputToProgrammeIso('2026-12-01T12:00', 'America/Toronto').toISOString(),
    '2026-12-01T17:00:00.000Z'
  );
});

test('UTC and timezone date boundaries remain in the expected wall date', () => {
  assert.equal(
    programmeDateToLocalInput('2026-12-31T23:30:00.000Z', 'UTC'),
    '2026-12-31T23:30'
  );
  assert.equal(
    programmeDateToLocalInput('2026-12-31T02:30:00.000Z', 'America/Toronto'),
    '2026-12-30T21:30'
  );
  assert.equal(
    programmeDateToLocalInput('2026-01-01T00:30:00.000Z', 'Africa/Lagos'),
    '2026-01-01T01:30'
  );
});

test('display formatter uses the stored timezone independent of the browser zone', () => {
  const instant = '2026-07-01T16:00:00.000Z';
  assert.match(formatProgrammeDate(instant, 'America/Toronto'), /12:00/);
  assert.match(formatProgrammeDate(instant, 'Africa/Lagos'), /5:00/);
  assert.match(formatProgrammeDate(instant, 'UTC'), /4:00/);
  assert.equal(formatProgrammeDate('invalid', 'UTC'), 'Schedule unavailable');
});
