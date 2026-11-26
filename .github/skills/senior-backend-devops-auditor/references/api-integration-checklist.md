# API Endpoint and Integration Checklist

Build inventories from actual registration/consumer evidence. A declared route/dependency does not establish that it is registered, invoked, configured, or operational.

## Endpoint inventory

For each registered endpoint, capture:

| Field | Evidence to identify |
|---|---|
| Method and full route | Prefix, version, registration order, router/plugin encapsulation |
| Handler | Source file, controller/handler, service and business operation |
| Access | Authentication, authorization, tenant/object ownership |
| Contract | Path/query parameters, body schema, validation, response schema |
| Outcomes | Expected status codes, error shape, failure behavior |
| Dependencies | DB objects/transactions, external services, workers |
| Consumers | Frontend or integration callers, scheduled/CLI callers |
| Quality | Pagination/limits, rate/request-size controls, tests, docs, runtime status |

Inspect missing/unregistered/duplicate/conflicting routes, prefixes/methods, registration order/encapsulation, request/response contract drift, parameter/body validation, authn/authz, status/error consistency, middleware, versioning, pagination, rate/request-size limits, overexposure, unused endpoints, nonexistent frontend targets, and false success.

## Environment inventory

Inspect declarations and references in env files/templates, schemas, runtime config, Dockerfiles and build arguments, Compose interpolation/`env_file`/runtime `environment`, CI/CD, service/deployment/infrastructure config, and source. Trace the full lifecycle: environment declaration → build argument → Dockerfile/build stage → image/bundle → Compose/runtime injection → application configuration → active consumer. Report a consolidated table without values:

| Variable | Purpose | Required | Declared | Configured status | Used by active code | Scope | Sensitive | Validation/status |
|---|---|---|---|---|---|---|---|---|
| `NAME` | [purpose] | [Yes/No] | [Yes/No] | [Present/Missing/Unknown] | [Yes/No/Unknown] | [dev/staging/prod] | [Yes/No] | [evidence] |

Find missing/undeclared/unused/misspelled/conflicting variables, type/URL/port/path errors, absent validation, unsafe defaults, environment crossover, hardcoded secrets, and backend secrets in frontend bundles. Distinguish build-time values from runtime values: a runtime container variable generally cannot rewrite values already compiled into a frontend bundle. Check Vite `VITE_*` or equivalent exposure and ensure secrets are never injected into frontend builds. Verify API and WebSocket URLs against container DNS, proxy routes, and actual service ports. “Configured” means presence only—not valid authentication, connectivity, or service health. Never include actual values. Essential missing config should fail startup clearly; optional integrations should report unavailable state without unnecessarily disabling unrelated modules.

## Integration trace and status

Trace:

**Dependency → configuration → initialization → registration → service invocation → operation → response/error handling → monitoring**

Include DB clients, auth providers, email, payments, media, WebSockets/realtime, storage, external APIs, notifications, queues/workers, schedules, webhooks, monitoring, and broadcast services as applicable.

Assign one evidenced status:

- FULLY OPERATIONAL
- CONFIGURED BUT UNVERIFIED
- PARTIALLY IMPLEMENTED
- IMPLEMENTED BUT NOT REGISTERED
- REGISTERED BUT NOT CONSUMED
- CONFIGURATION MISSING
- EXTERNAL SERVICE UNAVAILABLE
- DUPLICATED
- OBSOLETE
- UNUSED
- RESERVED FOR APPROVED FUTURE FUNCTIONALITY

Identify duplicate clients/services, avoidable external calls/cost, obsolete or unused integrations, and unmet approved architecture needs. Do not activate unnecessary integrations or remove approved future functionality. Do not initiate paid transactions, real notifications, public media, or sensitive data transfers without explicit authorization.

## Cross-layer findings

For frontend/backend contract issues identify both the backend contract and frontend consumer, determine which side is evidenced as defective, link related frontend IDs when available, and avoid duplicate findings. Do not recommend weakening server security. Recommend OpenAPI or equivalent only where it complements existing conventions.
