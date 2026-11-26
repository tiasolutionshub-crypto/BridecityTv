# 073C.1-A.5-R4 PostgreSQL Activation Procedure

## Scope

Apply only:

`backend/migrations/20261125_073c1a_conference_communication.sql`

Use the supplied acceptance script:

`docs/acceptance/073c1a5-r4-postgresql-acceptance.sql`

Do not change PostgreSQL ownership or authentication. Do not grant superuser, `CREATEDB`,
`CREATEROLE`, `BYPASSRLS`, or schema-owner privileges to `bridecity_connect_app`.

## 1. Timestamped protected backup

Run in WSL Ubuntu:

```bash
sudo install -d -m 700 -o postgres -g postgres /var/lib/postgresql/backups/073c1a

STAMP=$(date -u +%Y%m%d-%H%M%S)
BACKUP=/var/lib/postgresql/backups/073c1a/bridecity_connect_v2_dev_${STAMP}.dump
MANIFEST=/var/lib/postgresql/backups/073c1a/backup_manifest_${STAMP}.txt

sudo -u postgres pg_dump \
  --format=custom \
  --file="$BACKUP" \
  bridecity_connect_v2_dev

sudo test -s "$BACKUP"
sudo -u postgres pg_restore --list "$BACKUP" >"$MANIFEST"
sudo test -s "$MANIFEST"

sudo sha256sum "$BACKUP"
sudo stat -c 'size=%s mode=%a owner=%U:%G' "$BACKUP"
```

Complete archive readability verification:

```bash
sudo -u postgres pg_restore --file=/dev/null "$BACKUP"
sudo -u postgres pg_restore --list "$BACKUP" | tail -n 25
```

Stop on any failure. Archive readability is not a restoration test.

## 2. Freeze migration and acceptance checksums

```bash
PROJECT=/mnt/c/Users/USER/Downloads/Bride-City-Connect-V2-Complete
MIGRATION=$PROJECT/backend/migrations/20261125_073c1a_conference_communication.sql
ACCEPTANCE=$PROJECT/docs/acceptance/073c1a5-r4-postgresql-acceptance.sql
MIGRATION_SHA256=$(sha256sum "$MIGRATION" | awk '{print $1}')
ACCEPTANCE_SHA256=$(sha256sum "$ACCEPTANCE" | awk '{print $1}')

printf '%s  %s\n' "$MIGRATION_SHA256" "$MIGRATION"
printf '%s  %s\n' "$ACCEPTANCE_SHA256" "$ACCEPTANCE"
test "$(sha256sum "$MIGRATION" | awk '{print $1}')" = "$MIGRATION_SHA256"
test "$(sha256sum "$ACCEPTANCE" | awk '{print $1}')" = "$ACCEPTANCE_SHA256"
```

Do not embed the migration checksum in the migration file.

## 3. Existing-record baseline

```bash
sudo -u postgres psql \
  --set=ON_ERROR_STOP=1 \
  --dbname=bridecity_connect_v2_dev \
  --command="
    SELECT 'users' AS record_type,count(*) FROM public.users
    UNION ALL SELECT 'programmes',count(*) FROM public.programmes
    UNION ALL SELECT 'conference_admissions',count(*) FROM public.conference_admissions;
  "
```

Record the 3/2/2 baseline before rehearsal and compare after rollback.

## 4. Protected transactional rehearsal

Create exactly one validation copy and replace only the final transaction commit:

```bash
cp "$MIGRATION" /tmp/073c1a5_r4_validate.sql
sed -i 's/^COMMIT;$/ROLLBACK;/' /tmp/073c1a5_r4_validate.sql

test "$(grep -c '^COMMIT;' "$MIGRATION")" -eq 1
test "$(grep -c '^COMMIT;' /tmp/073c1a5_r4_validate.sql)" -eq 0
tail -n 8 /tmp/073c1a5_r4_validate.sql
sudo -u postgres chown postgres:postgres /tmp/073c1a5_r4_validate.sql
sudo -u postgres chmod 600 /tmp/073c1a5_r4_validate.sql
```

Then append the acceptance script before the final rollback:

```bash
sed -i '$d' /tmp/073c1a5_r4_validate.sql
cat "$ACCEPTANCE" >>/tmp/073c1a5_r4_validate.sql
printf 'ROLLBACK;\n' >>/tmp/073c1a5_r4_validate.sql
sudo -u postgres chown postgres:postgres /tmp/073c1a5_r4_validate.sql
sudo -u postgres chmod 600 /tmp/073c1a5_r4_validate.sql
```

Run the complete rehearsal:

```bash
sudo -u postgres psql \
  --set=ON_ERROR_STOP=1 \
  --set=MIGRATION_SHA256="$MIGRATION_SHA256" \
  --dbname=bridecity_connect_v2_dev \
  --file=/tmp/073c1a5_r4_validate.sql
```

The final command must be `ROLLBACK;`. Verify no migration objects or fixtures remain after rehearsal.
Delete the temporary copy only after successful verification:

```bash
sudo rm -f /tmp/073c1a5_r4_validate.sql
```

## 5. Privilege and security validation

Before final activation:

```sql
SELECT grantee,table_name,privilege_type
FROM information_schema.role_table_grants
WHERE table_schema='public'
  AND grantee='bridecity_connect_app'
ORDER BY table_name,privilege_type;

SELECT rolname, rolsuper, rolcreaterole, rolcreatedb, rolbypassrls
FROM pg_roles
WHERE rolname='bridecity_connect_app';

SELECT tablename,policyname,permissive,cmd
FROM pg_policies
WHERE schemaname='public'
  AND tablename IN (
    'conference_permission_overrides','conference_call_sessions',
    'conference_interaction_eligibility','conference_interaction_responses',
    'media_playlist_items','television_playout_runs'
  )
ORDER BY tablename,policyname;
```

Require no elevated role attributes and no migration-history insert grant.

## 6. Final activation

Execute only after backup, archive verification, checksum verification, privilege review,
record-preservation baseline and successful rollback rehearsal pass:

```bash
sudo -u postgres psql \
  --set=ON_ERROR_STOP=1 \
  --set=MIGRATION_SHA256="$MIGRATION_SHA256" \
  --dbname=bridecity_connect_v2_dev \
  --file="$MIGRATION"
```

## 7. Post-activation verification

```sql
SELECT name,checksum,applied_at
FROM public.bcc_schema_migrations
WHERE name='20261125_073c1a_conference_communication';

SELECT table_name
FROM information_schema.tables
WHERE table_schema='public'
  AND table_name IN (
    'conference_permission_overrides','conference_group_messages',
    'conference_private_rooms','conference_private_room_invitations',
    'conference_private_room_members','conference_call_sessions',
    'conference_interactions','conference_interaction_eligibility',
    'conference_interaction_responses','media_assets','media_playlists',
    'media_playlist_items','television_schedules','television_playout_runs'
  )
ORDER BY table_name;

SELECT 'users' AS record_type,count(*) FROM public.users
UNION ALL SELECT 'programmes',count(*) FROM public.programmes
UNION ALL SELECT 'conference_admissions',count(*) FROM public.conference_admissions;
```

## 8. Recovery separation

Post-commit recovery is separate from pre-commit rollback. A restore requires a separate explicit
owner decision and must not replace the authoritative database without authorization.
