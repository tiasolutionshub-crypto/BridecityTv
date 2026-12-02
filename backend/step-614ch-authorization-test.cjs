'use strict';

const assert = require('node:assert/strict');
const Module = require('node:module');
const path = require('node:path');

const backend = __dirname;


const servicePath = path.join(
  backend,
  'src/features/conference/conference-participant-tv-authorization-service.ts'
);

const originalLoad = Module._load;

let consentChecks = 0;
let ownershipChecks = 0;
let consentAllowed = true;
let ownershipAllowed = true;
let withdrawAfterFirstCheck = false;

const roomId = '11111111-1111-4111-8111-111111111111';
const sessionId = '22222222-2222-4222-8222-222222222222';
const participantId = '33333333-3333-4333-8333-333333333333';
const reporterId = 'reporter-test-614ch';
const directorId = '44444444-4444-4444-8444-444444444444';

Module._load = function(request, parent, isMain) {
  if (parent?.filename === servicePath) {
    if (request === './conference-participant-tv-selection-service') {
      return {
        async verifyParticipantTvSelection() {
          consentChecks++;

          if (!consentAllowed ||
              (withdrawAfterFirstCheck && consentChecks > 1)) {
            throw new Error('Participant consent denied');
          }

          return true;
        }
      };
    }

    if (request === './conference-tv-reporter-ownership-client') {
      return {
        async verifyConferenceTvReporterOwnership() {
          ownershipChecks++;
          return ownershipAllowed;
        }
      };
    }
  }

  return originalLoad.apply(this, arguments);
};

async function main() {
  const {
    verifyParticipantTvAuthorization
  } = require(servicePath);

  const context = {
    roomId,
    broadcastSessionId: sessionId,
    participantId,
    reporterId
  };

  const reset = () => {
    consentChecks = 0;
    ownershipChecks = 0;
    consentAllowed = true;
    ownershipAllowed = true;
    withdrawAfterFirstCheck = false;
  };

  reset();

  const success = await verifyParticipantTvAuthorization(
    directorId,
    context
  );

  assert.equal(success.verified, true);
  assert.equal(success.reporterId, reporterId);
  assert.equal(consentChecks, 2);
  assert.equal(ownershipChecks, 1);

  console.log('PASS: Authorized participant and reporter.');

  reset();
  ownershipAllowed = false;

  await assert.rejects(
    verifyParticipantTvAuthorization(directorId, context)
  );

  console.log('PASS: Reporter ownership rejection.');

  reset();
  consentAllowed = false;

  await assert.rejects(
    verifyParticipantTvAuthorization(directorId, context)
  );

  assert.equal(ownershipChecks, 0);

  console.log('PASS: Participant consent rejection.');

  reset();
  withdrawAfterFirstCheck = true;

  await assert.rejects(
    verifyParticipantTvAuthorization(directorId, context)
  );

  assert.equal(consentChecks, 2);

  console.log('PASS: Consent withdrawal during verification.');

  console.log('STEP 614CH TESTS PASSED');
}

main()
  .catch(error => {
    console.error('TEST FAILURE:', error);
    process.exitCode = 1;
  })
  .finally(() => {
    Module._load = originalLoad;
  });
