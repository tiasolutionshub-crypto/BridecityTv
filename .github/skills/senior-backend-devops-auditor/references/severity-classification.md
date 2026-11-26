# Severity and Evidence Classification

Assign each finding exactly one priority and one evidence status. Priority indicates impact; status indicates what is known. Confidence is recorded separately as High, Medium, or Low with rationale.

## Priority

| Priority | Name | Typical impact |
|---|---|---|
| P0 | Critical | Startup/rendering failure of essential backend, severe vulnerability/credential exposure, unauthorized access, data corruption/loss, critical integrity failure, essential service completely unavailable. Immediate attention. |
| P1 | High | Essential endpoint/business logic/authentication/authorization/migration/configuration/integration fails; serious concurrency/transaction/reliability defect; required worker does not execute. Resolve before operational acceptance. |
| P2 | Medium | Inefficient queries or moderate performance issue, incomplete error handling, non-critical configuration validation, resource weakness, API inconsistency, significant maintainability or complex-logic documentation gap. Correct before professional release. |
| P3 | Low | Minor naming/docs/organization issue, unused import, small redundant helper, non-critical configuration inconsistency. Refinement. |
| P4 | Enhancement | Non-defect opportunity for architecture, observability, automation, scalability, advanced optimization, or documentation maturity. |

Impact governs severity, not the category. A small code defect can be P0 if it exposes data; a performance concern is not automatically P2 without impact evidence.

## Evidence status

- **CONFIRMED** — definitive source/runtime/diagnostic evidence or safely reproduced.
- **PROBABLE** — strong evidence but runtime verification is incomplete.
- **REQUIRES VERIFICATION** — additional authorized access/configuration/testing is needed.
- **EXTERNAL BLOCKER** — unavailable DB/backend/service/infrastructure dependency prevents operation or verification.
- **ENHANCEMENT** — improvement opportunity, not a confirmed defect; assign P4.

Separate observations from hypotheses and confidence. Do not call inferred code paths runtime-confirmed. If a concern is potential, explain verification required. Do not invent test results, query plans, metrics, schemas, values, names, locations, or deployments.

## IDs, grouping, stacking

Use unique prefixes: BE, DB, API, ENV, OPS, SEC, INT, PERF, DOC, and DOCKER (e.g. `BE-001`, `DOCKER-001`). Preserve old IDs for regression comparison. Group related symptoms under root cause and avoid duplicate reports. Docker findings belong in the same consolidated register; do not create a separate priority system. Sort P0→P4; within priority rank security, data integrity, operational and functional impact, affected services/users, frequency, dependencies, performance, release readiness. Document real prerequisites and implementation ordering without changing severity.

Docker examples follow the same impact-based rules: exposed secrets, privileged containers enabling unauthorized host access, or essential service startup failure may be P0; broken essential container startup/routing or required service connectivity may be P1; material resource, persistence, health-check, or security-hardening defects may be P2; minor maintainability issues may be P3; nonessential optimization opportunities may be P4. These are examples, not automatic category mappings.
