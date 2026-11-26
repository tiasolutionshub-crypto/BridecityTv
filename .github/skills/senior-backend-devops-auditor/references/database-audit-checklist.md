# Database Audit Checklist

Inspect schema declarations, migrations, models/ORM, SQL, database roles, and actual catalogs only where authorized, safe read-only access exists. A migration file is not proof of application; declared state is not actual catalog state.

## Schema and integrity

- Tables/columns/names/types/defaults/nullability; PK/FK/unique/check constraints; identity/enum/generated declarations; timestamp/time-zone handling; numeric precision; JSON structures; ownership/relationships; cascade behavior; naming consistency.
- Missing/incorrect relations or constraints, orphan/duplicate records, inconsistent ownership, integrity risks, data retention and deletion behavior.
- Normalization/denormalization against real business rules and query patterns; duplicated/redundant data only where evidenced.
- Compare declared schema/migration history to actual catalog and application query usage when access permits; state when catalog access is unavailable.

## Query and performance

- Missing/redundant indexes, composite column order, scans, N+1, joins, round trips, subqueries, pagination, sorting, bounds, aggregation, over-fetching, pool exhaustion, lock contention, long transactions.
- Prefer read-only `EXPLAIN`. Do not run `EXPLAIN ANALYZE` against mutating, volatile, or expensive queries without separate approval. Query plans may still consume resources; assess safety first.
- Do not claim a query is faster without an actual comparison or clearly label it as an expected improvement with a measurement plan.

## Migrations and drift

- Ordering/versioning/checksums, duplicates/missing migrations, dependencies, transactional safety, lock/downtime risks, rollback, preservation of existing data, compatibility with active queries/roles, schema drift and migration-history integrity.
- Never apply migrations in audit mode. Before an explicitly approved migration, verify backup availability, impact/compatibility, rollback, and acceptance testing; approval must cover that migration.
- Do not invent applied state or assume a migration is reversible.

## Security

- Roles/grants/ownership and least privilege; RLS policies and bypass roles; table/function permissions; SECURITY DEFINER and fixed/secure search path; SQL injection; tenant/account isolation; transaction-local identity; pool connection reset and identity leakage.
- Unauthorized reads/writes, sensitive data, retention/deletion, encryption and backup protection.
- Verify application roles do not hold unnecessary admin privileges. Never loosen DB security to resolve application errors. Do not perform privileged/destructive operations in audit mode.

## Evidence

Report object names and exact locations only when observed. Separate source declarations, migration contents, actual catalog facts, query-plan facts, and assumptions. Do not expose row contents or secrets. Record unavailable DB/catalog access as a limitation or external blocker.
