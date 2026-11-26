import test from 'node:test';
import assert from 'node:assert/strict';

import {
  signGuestIdentityCookie,
  verifyGuestIdentityCookie
} from '../src/conference-guest-admission-service';

test('guest identity signing accepts valid signatures and rejects substitutions', () => {
  const secret = 'test-' + 'a'.repeat(32);
  const identity = '12345678-1234-1234-1234-123456789abc';
  const signed = signGuestIdentityCookie(identity, secret);

  assert.equal(
    verifyGuestIdentityCookie(signed, secret),
    identity
  );

  assert.equal(
    verifyGuestIdentityCookie(
      'abcdefab-cdef-abcd-abcd-abcdefabcdef.' + signed.split('.')[1],
      secret
    ),
    undefined
  );

  assert.equal(
    verifyGuestIdentityCookie(
      signed + '-tampered',
      secret
    ),
    undefined
  );
});
