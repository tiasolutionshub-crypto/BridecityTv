import assert from 'node:assert/strict';
import test from 'node:test';

import { detectContainer } from '../src/media-library-routes';

test('media container detection rejects client-only extensions and MIME values', () => {
  assert.equal(
    detectContainer(Buffer.from([0xff, 0xfb, 0x90, 0x64, 0, 0, 0, 0, 0, 0, 0, 0])),
    'audio/mpeg'
  );
  assert.equal(
    detectContainer(Buffer.from('RIFF0000WAVE', 'ascii')),
    'audio/wav'
  );
  assert.equal(
    detectContainer(Buffer.from('0000ftypisom0000', 'ascii')),
    'video/mp4'
  );
  assert.equal(
    detectContainer(Buffer.from('plain text disguised as video', 'utf8')),
    null
  );
});
