# 073E.3 Corrected Conference Persistence Package — Owner Procedure

## Status and scope

This is an owner-controlled procedure for the corrected successor package:

- Migration: `backend/migrations/20261126_073e3_conference_communication_corrected.sql`
- Application-role acceptance: `docs/acceptance/073e3-successor-acceptance.sql`
- Worker-role acceptance: `docs/acceptance/073e3-worker-acceptance.sql`
- Retention-role acceptance: `docs/acceptance/073e3-retention-worker-acceptance.sql`
- Multi-session concurrency harness: `backend/scripts/073e3-concurrency-acceptance.sh`

The frozen 073C.1 migration, procedure and acceptance SQL are not to be edited or applied.
The successor starts from the current unmigrated baseline; it does not require the frozen
migration to run first. This package was not run against PostgreSQL as part of implementation.

The current approval does **not** authorize role creation, grants, migration rehearsal or
activation, worker activation, or test data mutation. Obtain separate owner authorization for
those database actions before proceeding. Use only the existing project and database:
`bridecity_connect_v2_dev`.

## 1. Required database identities

The migration intentionally fails unless the following owner-provisioned roles already exist:

| Login | Attributes | Membership | Granted capability |
|---|---|---|---|
| `bcc_playout_worker` | `LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS` | No memberships | Execute only the protected playout claim/transition functions |
| `bcc_retention_worker` | `LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS` | No memberships | Execute only the bounded retention function |

Neither role may be the application role, a member of the application role, or a member of a
privileged role. The application role must not be a member of either worker role. Do not put
worker passwords in scripts, command arguments, source files, or this report.

If separately authorized, an owner can provision each role in a protected PostgreSQL
administrative session, then set its password using the interactive `\password` prompt. Do not
run this now. The password must be stored in an owner-protected secret source readable only by
the corresponding worker process.

The application backend keeps its existing `DB_*` identity. The retention process uses the
fixed login `bcc_retention_worker` and protected configuration names `BCC_RETENTION_DB_HOST`,
`BCC_RETENTION_DB_PORT`, `BCC_RETENTION_DB_NAME`, and `BCC_RETENTION_DB_PASSWORD`. The worker
is opt-in only through `BCC_RETENTION_WORKER_ENABLED=true`; do not set it until the database
role, migration, acceptance and owner activation are complete. No playout process has been
implemented or activated; its login remains reserved.

## 2. Freeze artifacts and verify a protected backup

From WSL Ubuntu, use the existing project path:

```bash
PROJECT=/mnt/c/Users/USER/Downloads/Bride-City-Connect-V2-Complete
DB=bridecity_connect_v2_dev
MIGRATION=$PROJECT/backend/migrations/20261126_073e3_conference_communication_corrected.sql
ACCEPTANCE=$PROJECT/docs/acceptance/073e3-successor-acceptance.sql
WORKER_ACCEPTANCE=$PROJECT/docs/acceptance/073e3-worker-acceptance.sql
RETENTION_ACCEPTANCE=$PROJECT/docs/acceptance/073e3-retention-worker-acceptance.sql

sudo install -d -m 700 -o postgres -g postgres /var/lib/postgresql/backups/073e3
STAMP=$(date -u +%Y%m%d-%H%M%S)
BACKUP=/var/lib/postgresql/backups/073e3/${DB}_${STAMP}.dump
MANIFEST=/var/lib/postgresql/backups/073e3/${DB}_${STAMP}.manifest

sudo -u postgres pg_dump --format=custom --file="$BACKUP" "$DB"
sudo test -s "$BACKUP"
sudo -u postgres pg_restore --list "$BACKUP" >"$MANIFEST"
sudo test -s "$MANIFEST"
sudo -u postgres pg_restore --file=/dev/null "$BACKUP"
sudo sha256sum "$BACKUP"
sudo stat -c 'size=%s mode=%a owner=%U:%G' "$BACKUP"
```

Stop on any backup or archive-readability failure. Archive readability is not a restore test.
Do not restore over or replace the authoritative database.

Record a baseline snapshot of the existing users, programmes, admissions and other owner-selected
business data. The previous read-only audit observed 3 users, 2 programmes and 2 admissions;
re-query and record current counts rather than assuming they remain unchanged:

```bash
sudo -u postgres psql --set=ON_ERROR_STOP=1 --dbname="$DB" --command="
  SELECT 'users' AS relation,count(*) FROM public.users
  UNION ALL SELECT 'programmes',count(*) FROM public.programmes
  UNION ALL SELECT 'conference_admissions',count(*) FROM public.conference_admissions;"
```

## 3. Verify frozen and successor checksums

The frozen package checksums must remain:

```text
20261125_073c1a_conference_communication.sql
864eb29e8da44ae555d9f3ea6c19bf40db4e25c9dbef9dbf3f18923b477efc69
073C1A1-postgresql-migration-procedure.md
9d4295b5423648785ecba830b069ab5d591df485126f2697b5906b0d84930277
073c1a5-r4-postgresql-acceptance.sql
57bf36aec0f5940667404a48a26cfe7ed610cea60f2f5e1438904c1d96d4a932
```

Compute, record, and re-verify the successor artifact hashes after final review:

```bash
sha256sum "$MIGRATION" "$ACCEPTANCE" "$WORKER_ACCEPTANCE" \
  "$RETENTION_ACCEPTANCE" \
  "$PROJECT/backend/scripts/073e3-concurrency-acceptance.sh"
```

Pass the migration hash to `psql` as `MIGRATION_SHA256`; the SQL file records that supplied
hash in its migration history. Do not edit the migration after computing the hash. If it changes,
recompute and review the complete package before proceeding.

## 4. Transactional migration rollback rehearsal

This step requires separate owner authorization and the two pre-provisioned worker roles. It is
for schema/data rollback rehearsal only; it does not run application acceptance against
uncommitted objects.

Create a protected temporary copy and change only its final `COMMIT;` to `ROLLBACK;`:

```bash
cp "$MIGRATION" /tmp/073e3-rollback-rehearsal.sql
test "$(grep -c '^COMMIT;$' "$MIGRATION")" -eq 1
sed -i '$s/^COMMIT;$/ROLLBACK;/' /tmp/073e3-rollback-rehearsal.sql
test "$(grep -c '^COMMIT;$' /tmp/073e3-rollback-rehearsal.sql)" -eq 0
test "$(grep -c '^ROLLBACK;$' /tmp/073e3-rollback-rehearsal.sql)" -eq 1
sudo chown postgres:postgres /tmp/073e3-rollback-rehearsal.sql
sudo chmod 600 /tmp/073e3-rollback-rehearsal.sql
```

Run the rehearsal only after backup, checksums and role review pass:

```bash
MIGRATION_SHA256=$(sha256sum "$MIGRATION" | awk '{print $1}')
sudo -u postgres psql --set=ON_ERROR_STOP=1 \
  --set=MIGRATION_SHA256="$MIGRATION_SHA256" \
  --dbname="$DB" --file=/tmp/073e3-rollback-rehearsal.sql
```

Verify that all successor-only tables, functions, policies and the migration-history row are
absent after rollback. Re-query and compare the captured business-data baseline. Do not append
the application acceptance file to this rehearsal and do not claim a second session can see
uncommitted migration objects. Remove only the named temporary rehearsal file after verification:

```bash
sudo rm -f /tmp/073e3-rollback-rehearsal.sql
```

## 5. Migration activation — separately authorized owner action

Only after a successful rehearsal, protected backup verification, recorded checksums, baseline
comparison and role/privilege review may an owner decide whether to activate. Activation is not
authorized by the implementation approval in this task.

If separately authorized, run the final migration exactly once against the existing database:

```bash
MIGRATION_SHA256=$(sha256sum "$MIGRATION" | awk '{print $1}')
sudo -u postgres psql --set=ON_ERROR_STOP=1 \
  --set=MIGRATION_SHA256="$MIGRATION_SHA256" \
  --dbname="$DB" --file="$MIGRATION"
```

The script contains its own transaction. Stop if it fails; do not retry an uncertain partial
execution before checking transaction state and migration history. Do not use the frozen
073C.1 SQL.

## 6. Post-commit single-session application acceptance

Only after an owner has committed activation, connect directly as `bridecity_connect_app`
(not `SET ROLE`) so the tests exercise the actual `session_user` contract. Supply fixture UUIDs
for an active approved room moderator, two distinct active/verified admitted participants in
that room, and a different room. Both participant accounts must be available and authorized to
call each other; no active calls may exist for them. The script runs in one transaction and ends
with `ROLLBACK`.

```bash
PGDATABASE="$DB" psql --set=ON_ERROR_STOP=1 \
  --set=room_id="$BCC_ACCEPT_ROOM_ID" \
  --set=other_room_id="$BCC_ACCEPT_OTHER_ROOM_ID" \
  --set=moderator_id="$BCC_ACCEPT_MODERATOR_ID" \
  --set=caller_admission_id="$BCC_ACCEPT_CALLER_ADMISSION_ID" \
  --set=caller_user_id="$BCC_ACCEPT_CALLER_USER_ID" \
  --set=callee_admission_id="$BCC_ACCEPT_CALLEE_ADMISSION_ID" \
  --set=callee_user_id="$BCC_ACCEPT_CALLEE_USER_ID" \
  --dbname="$DB" --username=bridecity_connect_app \
  --file="$ACCEPTANCE"
```

Expected checks include group-message access, cross-room denial, moderator impersonation denial,
interaction eligibility and duplicate response rejection, private-room invitation authorization,
caller/callee call transition authorization, and application-role denial of worker privileges.
All fixture writes are rolled back.

Run `073e3-worker-acceptance.sql` through a direct `bcc_playout_worker` connection after
supplying an approved, currently runnable schedule ID and an idempotency key. It checks same-key
identity and worker transitions inside a transaction that rolls back. The retention role must be
tested by directly running `073e3-retention-worker-acceptance.sql`; that script invokes the
bounded function inside a transaction and rolls all cleanup effects back. Its return value is
not proof that an expired record was actually deleted. A data-specific deletion assertion needs
an owner-created and owner-approved fixture, then separate review.

## 7. Multi-session concurrency acceptance

The concurrency harness intentionally refuses to run unless `PGDATABASE` ends in
`_acceptance`. The existing development database is not a concurrency test database. Creating
or cloning an isolated database is not authorized here; the concurrency tests are therefore
**blocked** pending separate owner consideration and approval for a test target.

If separately approved, provide a committed corrected schema in an isolated `*_acceptance`
database, direct `.pgpass` entries for the app and worker logins, and fixtures meeting these
conditions:

- Two distinct, approved, currently runnable schedules with valid approved media/playlist.
- Two distinct active and verified participants admitted to the same room, with no active call.
- A media owner with less than 4 GiB of active media, so one 6 GiB test reservation can succeed.

Then run:

```bash
PGDATABASE=bridecity_connect_v2_acceptance \
  bash "$PROJECT/backend/scripts/073e3-concurrency-acceptance.sh" \
  "$SCHEDULE_A" "$SCHEDULE_B" "$ROOM_ID" \
  "$CALLER_ADMISSION_ID" "$CALLER_USER_ID" \
  "$CALLEE_ADMISSION_ID" "$CALLEE_USER_ID" "$QUOTA_OWNER_ID"
```

The harness starts independent PostgreSQL sessions to test same-key playout idempotency,
different-key single-output contention, canonical-user call serialization and per-owner quota
reservation. It creates temporary database rows, marks temporary playout runs failed, cancels
the test call, deletes its media rows, and uses temporary local output files. Do not run it
against the authoritative development database without separate owner approval and a reviewed
cleanup plan.

## 8. Proposed table-specific privilege design

Observed direct backend SQL operations below are a least-privilege starting point, not proof that
external, manual, recovery or scheduled consumers do not exist. Do not execute grant changes
until all consumers are verified. No global RLS or blanket revocation is proposed.

| Existing public table | Backend-observed direct operations | Proposed app access after dependency review |
|---|---|---|
| `audit_events` | SELECT, INSERT | SELECT, INSERT |
| `auth_tokens` | SELECT, INSERT, UPDATE | SELECT, INSERT, UPDATE |
| `broadcast_authorizations` | SELECT, INSERT, UPDATE | SELECT, INSERT, UPDATE |
| `broadcast_participant_notices` | SELECT, INSERT | SELECT, INSERT |
| `broadcast_requests` | SELECT, INSERT | SELECT, INSERT |
| `broadcast_sessions` | SELECT, INSERT, UPDATE | SELECT, INSERT, UPDATE |
| `conference_admissions` | SELECT, INSERT, UPDATE | SELECT, INSERT, UPDATE |
| `conference_media_permissions` | SELECT, INSERT, UPDATE | SELECT, INSERT, UPDATE |
| `conference_moderation_events` | INSERT | INSERT |
| `conference_rooms` | SELECT, INSERT, UPDATE | SELECT, INSERT, UPDATE |
| `guest_identities` | SELECT, INSERT, UPDATE | SELECT, INSERT, UPDATE |
| `invitations` | SELECT, INSERT, UPDATE | SELECT, INSERT, UPDATE |
| `moderator_applications` | SELECT, INSERT, UPDATE | SELECT, INSERT, UPDATE |
| `platform_roles` | SELECT, INSERT, UPDATE | SELECT, INSERT, UPDATE |
| `programme_change_events` | INSERT | INSERT |
| `programme_sessions` | SELECT, INSERT, UPDATE | SELECT, INSERT, UPDATE |
| `programmes` | SELECT, INSERT, UPDATE | SELECT, INSERT, UPDATE |
| `user_credentials` | SELECT, INSERT, UPDATE | SELECT, INSERT, UPDATE |
| `user_sessions` | SELECT, INSERT, UPDATE, DELETE | SELECT, INSERT, UPDATE, DELETE |
| `users` | SELECT, INSERT, UPDATE | SELECT, INSERT, UPDATE |
| `attendance_sessions` | No direct backend SQL found | Preserve current grants pending dependency review |
| `broadcast_events` | No direct backend SQL found | Preserve current grants pending dependency review |
| `community_groups` | No direct backend SQL found | Preserve current grants pending dependency review |
| `community_memberships` | No direct backend SQL found | Preserve current grants pending dependency review |
| `conversation_members` | No direct backend SQL found | Preserve current grants pending dependency review |
| `conversation_messages` | No direct backend SQL found | Preserve unchanged pending dependency verification |
| `conversations` | No direct backend SQL found | Preserve current grants pending dependency review |
| `email_delivery_events` | No direct backend SQL found | Preserve current grants pending dependency review |
| `messages` | No direct backend SQL found | Preserve unchanged pending dependency verification |
| `notifications` | No direct backend SQL found | Preserve current grants pending dependency review |
| `poll_votes` | No direct backend SQL found | Preserve current grants pending dependency review |
| `polls` | No direct backend SQL found | Preserve current grants pending dependency review |
| `programme_staff` | No direct backend SQL found | Preserve current grants pending dependency review |
| `registrations` | No direct backend SQL found | Preserve current grants pending dependency review |

The successor migration creates these additional tables with narrow table-specific grants and
selective RLS:

| New table | Application role | Worker role |
|---|---|---|
| `conference_permission_overrides` | SELECT, INSERT, UPDATE | None |
| `conference_group_messages` | SELECT, INSERT, UPDATE, DELETE (RLS-scoped) | Retention function only |
| `conference_private_rooms` | SELECT, INSERT, UPDATE (owner policy) | None |
| `conference_private_room_invitations` | SELECT, INSERT, UPDATE (creator/recipient policies) | None |
| `conference_private_room_members` | SELECT, INSERT, UPDATE, DELETE (member/room policies) | None |
| `conference_call_sessions` | SELECT, INSERT; transitions via protected function | Retention function only |
| `conference_interactions` | SELECT, INSERT, UPDATE (room moderator policies) | None |
| `conference_interaction_eligibility` | SELECT, INSERT, UPDATE (room/admission policies) | None |
| `conference_interaction_responses` | SELECT, INSERT (eligibility policy) | None |
| `media_assets` | SELECT, INSERT, UPDATE, DELETE (owner/director policies) | None |
| `media_playlists` | SELECT, INSERT, UPDATE, DELETE (owner policies) | None |
| `media_playlist_items` | SELECT, INSERT, UPDATE, DELETE (owner policies) | None |
| `television_schedules` | SELECT, INSERT, UPDATE (owner/director policies) | None |
| `television_playout_runs` | No direct access | Claim/transition functions only for `bcc_playout_worker` |

`bcc_schema_migrations` is owner-managed and receives no application grant. The application role
does not execute playout or retention functions.

## 9. External integrations and worker activation gates

- **Retention:** Source only. Before activation, obtain separate owner approval, provision the
  dedicated role and protected `BCC_RETENTION_DB_*` values, apply and accept the migration,
  review bounded cleanup effects, and authorize process supervision. No guest cleanup is added.
- **Automatic television playout:** Database claim/transition functions exist, but no approved
  scheduled-media engine/bridge contract, recurrence execution, media-fetch API, fallback,
  or independent playout worker process was verified. Do not activate or transmit. Provide the
  approved television ingest/output contract before implementation continues.
- **LiveKit:** Provide protected backend configuration for `LIVEKIT_API_KEY`,
  `LIVEKIT_API_SECRET` and `LIVEKIT_PUBLIC_URL`; values must never be placed in frontend
  `VITE_*` variables or shared in chat. No account/service creation is authorized.
- **Television integration:** Existing clients consume `CONFERENCE_TV_SERVER_URL` and
  `CONFERENCE_TV_BACKEND_SECRET_FILE`; the frontend declares `VITE_CONFERENCE_TV_WS_URL`.
  Supply the authorized development service endpoints/secret file through protected runtime
  configuration. Do not change production routing.
- **Media processing:** `media-processing.ts` uses FFmpeg and FFprobe, with optional
  `BCC_FFMPEG_PATH`, `BCC_FFPROBE_PATH` and protected `BCC_MEDIA_STORAGE_PATH`. The previous
  audit did not find FFmpeg/FFprobe on the WSL PATH. Package installation and privileged storage
  creation require separate owner authorization.
- **Private communication:** No server-side private message content or decryption-key storage is
  introduced. Private rooms remain metadata-only; no functioning private messaging or media-call
  claim is made. Bishop-approved device-only E2EE requires a verified protocol and browser
  device-key implementation before activation.

## 10. Docker and development lifecycle

Only the standalone backend Dockerfile was found; no active Compose, proxy or CI container
deployment was verified. It is not part of the current WSL development loop. No Dockerfile,
image, container, network, volume, port or production routing change is included. The local
development lifecycle setting remains `BCC_DISABLE_CONFERENCE_LIFECYCLE=true`; do not change it.
