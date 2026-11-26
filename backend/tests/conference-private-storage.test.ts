import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';

test('073C.1 migration prohibits private message content storage', async () => {
  const migration = await readFile(
    'migrations/20261125_073c1a_conference_communication.sql',
    'utf8'
  );

  assert.doesNotMatch(migration, /conference_private_messages/i);
  assert.doesNotMatch(migration, /private_message_content/i);
  assert.doesNotMatch(migration, /encrypted_message_archive/i);
  assert.doesNotMatch(migration, /private_decryption/i);
  assert.match(migration, /conference_private_room_members/i);
  assert.match(migration, /public_identity_key bytea/i);
  assert.match(migration, /interval '30 days'/i);
});

test('corrected migration defines RLS surfaces and external checksum tracking', async () => {
  const migration = await readFile(
    'migrations/20261125_073c1a_conference_communication.sql',
    'utf8'
  );

  for (const table of [
    'conference_permission_overrides',
    'conference_call_sessions',
    'conference_interaction_eligibility',
    'conference_interaction_responses',
    'media_playlist_items',
    'television_playout_runs'
  ]) {
    assert.match(migration, new RegExp(`ALTER TABLE public\\.${table} ENABLE ROW LEVEL SECURITY`));
    assert.match(migration, new RegExp(`ALTER TABLE public\\.${table} FORCE ROW LEVEL SECURITY`));
  }

  assert.match(migration, /bcc_schema_migrations/);
  assert.match(migration, /MIGRATION_SHA256/);
  assert.doesNotMatch(migration, /sha256sum|checksum\s*=/i);
});

test('R4 activation package includes executable acceptance and canonical playout', async () => {
  const migration = await readFile(
    'migrations/20261125_073c1a_conference_communication.sql',
    'utf8'
  );
  const acceptance = await readFile(
    '../docs/acceptance/073c1a5-r4-postgresql-acceptance.sql',
    'utf8'
  );

  assert.match(migration, /bcc_claim_playout_run/);
  assert.match(migration, /bcc-playout-worker/);
  assert.match(migration, /bcc_retention_cleanup/);
  assert.match(migration, /EXCEPT(?:ION|ED).*Duplicate response|Duplicate response/i);
  assert.match(acceptance, /SET LOCAL ROLE bridecity_connect_app/);
  assert.match(acceptance, /Duplicate vote was accepted/);
  assert.match(acceptance, /Caller accepted its own call/);
  assert.match(acceptance, /private_room_members/);
  assert.match(acceptance, /ROLLBACK/);
});
