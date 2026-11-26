# Backend Audit Checklist

Adapt to the actual framework and business requirements. Trace active operations rather than assuming source-file presence proves functionality. Record inspected surfaces and evidence; do not change state during read-only audits.

## Architecture and runtime

- Framework/version, language/runtime, application entry points, server initialization, module/plugin boundaries, route registration order/encapsulation, controllers/handlers, services, middleware/hooks.
- Authentication, authorization, identity propagation, tenant/account isolation, data access, transactions, error boundaries, external integrations, workers, schedulers, realtime, media/file services, caches, logging/monitoring, tests, build/deployment.
- Development/staging/production isolation, startup dependencies, service ownership, config validation, actual active runtime compared with declarations.
- Trace request-to-response and worker/integration paths, including registration, invocation, data side effects, errors, retries, cleanup, and observability.

## Business logic and reliability

- Incorrect/incomplete rules, conditionals, input validation, state transitions, duplicate operations, false success, placeholders, unreachable logic, unhandled exceptions/rejections, incorrect async sequencing, error propagation/fallbacks.
- Transaction boundaries, rollback, idempotency, races, deadlocks, concurrency/locking, timeouts, retry limits, duplicate job/request behavior, resource leaks, connection cleanup, memory/CPU growth, blocking operations, unbounded work.
- Verify authorization at the operation/data boundary, not just UI or route visibility. Check object/tenant ownership and state transition preconditions.
- Verify success responses correspond to completed intended work; errors remain observable and correctly classified.

## Execution and performance

- Algorithmic complexity, loops/data structures, sequential versus safe concurrent work, excessive DB calls/N+1, round trips, serialization, payload size, network/filesystem blocking, external calls, caching correctness, backpressure, queues, polling, timeouts, logging cost.
- Use measurements/profiles only when actually and safely obtained. State workload and method. Source-based risks are not measured bottlenecks.
- Assess correctness/security/data-consistency tradeoffs before recommending optimization; avoid speculative micro-optimization and stale-permission/sensitive-data caching.

## Tests and verification

- Identify test architecture and coverage for business rules, APIs, authn/authz, DB constraints/migrations/transactions, concurrency, integrations, workers, error paths, cleanup/recovery, security, and performance.
- Inspect test side effects before execution. Use only tests that are safe and non-mutating by default. Fixtures, generated output, DB writes, external services, and state changes require approval and isolation.
- Preserve legitimate tests; never delete assertions, weaken validation, or call mocks operational proof.
- Distinguish expected 401/403/404 and other intended operational failures from defects.

## Dead-code assessment

Inspect unused imports/variables/functions/classes/services, unregistered routes, obsolete controllers, duplicate logic, legacy branches, deprecated dependencies, abandoned flags, unused middleware/config/scripts, competing DB access, redundant workers, debug code, and active mocks.

Before recommending removal, check static and dynamic references, framework registration, runtime and external consumers, CLI/admin/scheduled usage, tests, migrations/recovery, and approved future functionality. Classify candidates as SAFE REMOVAL CANDIDATE, REQUIRES FURTHER VERIFICATION, LEGACY BUT STILL ACTIVE, RESERVED FOR FUTURE FUNCTIONALITY, REQUIRED FOR MIGRATION OR RECOVERY, or DO NOT REMOVE. State benefits and dependency risks. Do not remove without explicit approval.

## Findings

Describe actual evidence, root cause or qualified hypothesis, expected/actual behavior, operational/user impact, exact location if verified, recommended correction, alternatives when relevant, dependencies, complexity, risks, acceptance criteria, and approval requirement. Do not imply all backend modules are operational based on a startup or health check alone.
