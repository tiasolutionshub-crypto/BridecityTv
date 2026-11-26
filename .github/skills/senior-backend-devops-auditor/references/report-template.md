# Backend and DevOps Audit Report Template

Adapt to requested mode; mark excluded areas **Not Assessed** or out of scope. Do not invent evidence. A file copy of this report is permitted only if the user explicitly requests a saved report.

# Backend and DevOps Audit — [Project] — [Date]

**Mode:** [mode]
**Scope:** [services/modules/environments]
**Evidence limits:** [access/runtime/backend/database/environment/container constraints]

## A. Executive summary

[Condition, critical risks, operational blockers, coverage limits, release readiness.]

## B. Actual system architecture

[Verified runtime/framework/language, entry points, services, route flow, auth, data, workers, integrations, deployment boundaries. Separate declared from observed.]

## C. Audit coverage

- Files/services/endpoints/schemas/configs actually inspected:
- Runtime environments and access:
- Commands/tools actually used:
- Tests/diagnostics and their side effects:
- Docker/container files and runtime status inspected:
- Not inspected / limitations:

## D. Backend quality scorecard

Scores 0–100 only with supporting evidence and coverage rationale; otherwise **Not Assessed**. Do not assign unsupported completion percentages or imply certification.

| Area | Score | Evidence/coverage |
|---|---:|---|
| Backend correctness | [0–100 / Not Assessed] | |
| Database integrity | | |
| Database performance | | |
| API quality | | |
| Integration completeness | | |
| Configuration quality | | |
| Docker/container infrastructure | | |
| Security | | |
| Infrastructure reliability | | |
| Performance | | |
| Code maintainability | | |
| Documentation | | |
| Test coverage | | |

## E. Priority summary

| Priority | Total | Confirmed | Probable | Requires verification | External blocker | Enhancement |
|---|---:|---:|---:|---:|---:|---:|
| P0 Critical | | | | | | |
| P1 High | | | | | | |
| P2 Medium | | | | | | |
| P3 Low | | | | | | |
| P4 Enhancement | | | | | | |

Each issue is counted once.

## F. Consolidated priority-stacked issue register

| Rank | Issue ID | Priority | Module | Finding | Verification | Complexity |
|---:|---|---|---|---|---|---|
| 1 | [BE-001 / DOCKER-001] | [P0–P4] | | | | [Small/Medium/Large/Unknown] |

### [BE-001] — [Title]

- **Priority / category / status:** [one priority; category; one evidence status]
- **Confidence:** [High/Medium/Low + rationale]
- **Affected service/module:** [actual]
- **Location:** [verified file:line or unavailable]
- **Description and evidence:** [facts, method, result]
- **Root cause:** [evidence or labeled hypothesis]
- **Expected / actual behavior:** [do not invent]
- **Operational/business impact:** [scope, frequency, users/services]
- **Recommended correction / alternatives:** [advisory unless approved]
- **Dependencies:** [IDs or none identified]
- **Complexity / risks:** [estimate and caveats]
- **Acceptance criteria:** [observable verification]
- **Approval requirement:** [read-only recommendation or explicit scoped approval]
- **Proposed configuration/code:** [focused Docker/proxy/Compose snippet when useful; redact secrets]

Include the other requested per-issue fields as relevant; never omit evidence or confuse status with priority.

## G. Database audit

[Schema/catalog comparison, constraints, query/index evidence, security, migration ordering/drift/rollback, access limitations. Do not claim a migration applied because a file exists.]

## H. Environment-variable inventory

| Variable | Purpose | Required | Declared | Configured | Used | Scope | Sensitive | Status |
|---|---|---|---|---|---|---|---|---|
| [NAME only] | | | | [Present/Missing/Unknown] | | | | |

Do not include values or credentials. Presence is not successful authentication/connectivity.

## I. API endpoint inventory

| Method | Registered route | Source/handler/service | AuthN/AuthZ | Request/response | Dependencies | Consumers | Tests/runtime status |
|---|---|---|---|---|---|---|---|

List only evidenced endpoints and registration/verification status.

## J. Integration utilization matrix

| Integration | Config/init/registration/invocation evidence | Status | Consumers | Errors/monitoring | Findings |
|---|---|---|---|---|---|

Use defined integration statuses; mocked/unavailable integrations are not operationally verified.

## K. Dead-code removal inventory

| Candidate | Classification | Reference checks | Potential benefit | Dependency/risk | Approval |
|---|---|---|---|---|---|

Do not remove code without explicit approval.

## L. Performance assessment

[Observed bottlenecks, real measurements and method, source-based risks, proposed measurement plan, tradeoffs.]

## M. DevOps and infrastructure assessment

[Runtime, deployment, process, containers/network, backups/recovery, resources, monitoring, evidence and limits.]

## M1. Docker and container infrastructure

Merge all Docker findings into Section F's consolidated P0–P4 issue register; use `DOCKER-001`-style IDs. Do not create a separate severity system. Discover actual files and mark usage as active, reserved, obsolete, or unverified.

### Docker configuration inventory

| File | Location | Purpose | Environment | Active usage | Status |
|---|---|---|---|---|---|

### Container service inventory

| Service | Image | Port | Dependencies | Health | Operational status |
|---|---|---|---|---|---|

### Docker environment-variable inventory

| Variable | Build/runtime | Required | Declared | Consumed | Status |
|---|---|---|---|---|---|

### Docker defect details

For each DOCKER issue include priority, exact file/line where available, affected container/service, evidence, root cause, operational impact, security implications, recommendation, proposed configuration/code where useful, risks, acceptance criteria, complexity, dependencies, and approval requirement.

Assess frontend/backend Dockerfiles, Compose/overrides, `.dockerignore`, Nginx/reverse proxy, entrypoints, health checks, CI/CD, environment lifecycle, app/proxy/port/route/storage consistency, security, performance, and potentially unnecessary infrastructure. Do not claim image/container runtime verification unless it was safely and actually performed.

## N. Security and privacy assessment

[Findings, impact, safeguard recommendations; secret-safe, non-intrusive.]

## O. Code documentation assessment

[Significant undocumented, inaccurate, or sensitive logic; advisory improvements.]

## P. Proposed correction roadmap

1. Critical security and data-integrity recovery.
2. Essential backend and API functionality.
3. Database and configuration corrections.
4. Required integration activation.
5. Reliability and performance optimization.
6. Approved dead-code removal.
7. Backend documentation improvements.
8. Final regression and operational acceptance.

Respect dependencies; do not activate or remove integrations without approval.

## Q. Proposed implementation authorization

[Exact correction package, evidence, affected scope, rationale, risks, test and rollback plan, preview. Ask the required YES/NO question. If no package is proposed or YES is not received, remain read-only.]

## R. Release readiness

Return exactly one: **NOT READY**, **CONDITIONALLY READY**, or **READY FOR BACKEND ACCEPTANCE**.

[Evidence-based rationale and unresolved blockers. Not a guarantee of defect-free software.]

## S. Audit compliance declaration

- Tools/commands used:
- Files inspected:
- Application files modified: [Yes/No]
- Database records modified: [Yes/No]
- Services restarted: [Yes/No]
- Production operations performed: [Yes/No]
- Explicit approval obtained: [No / Yes, exact scope]
- State-changing tests or checks not run and why:
- Unauthorized actions: [None / explain accurately]
