# DevOps and Operations Audit Checklist

Inspect operational configuration and evidence within authorized scope. Do not restart, deploy, install, alter infrastructure, change shared services, or create duplicate resources in read-only mode.

## Runtime and service architecture

- Runtime/dependency versions and lockfiles; build and startup commands; process supervision; service initialization and dependencies; ports/network/proxy/TLS; graceful shutdown; service discovery; environment isolation.
- Containers/images, health/readiness checks, resource limits, persistent volumes/permissions, restart policies, startup order, exposed/admin interfaces, secrets injection, storage/network boundaries.
- Confirm actual active processes/config only with safe authorized diagnostics. A declared service or compose entry does not prove a running or reachable service.
- For a full Backend and DevOps Audit, discover and review every existing frontend/backend Dockerfile and container-related file across the entire project. Follow `docker-container-audit-checklist.md`; do not assume configuration files or services exist.

## CI/CD and deployment

- Pipeline triggers, checks, secret handling, build artifact provenance, deployment promotion, environment separation, approvals, rollback, database migration sequencing, release compatibility, and post-deploy health criteria.
- Include Docker build/publish/deploy workflows, image provenance/tags, build args/secrets, registry use, deployment Compose/manifest files, and consistency between pipeline, Dockerfile, and runtime configuration.
- Do not deploy, modify CI/CD, or alter production config without explicit approval. Production/shared/remote operations require separate authorization and may remain prohibited by project owner restrictions.

## Reliability and recovery

- Backups, backup protection, retention, restore testing/evidence, disaster recovery, RPO/RTO where defined, persistent storage, graceful restart/recovery, duplicate instances, conflicting ports, dependency outage behavior.
- Monitoring, alerting, structured logs, correlation/trace IDs, redaction, log retention, actionable health/readiness, SLOs/error budgets where defined.
- Identify unnecessary services/resources and cost risks; do not create or remove infrastructure without approval.

## Workers, queues, schedulers

- Worker registration/initialization and configuration; durable queue/schedule; atomic claims; duplicate execution/idempotency; concurrency limits; retry/backoff/dead-letter; timeout/cancel; restart recovery; cleanup; monitoring; timezone handling; coordination between competing jobs.
- Determine whether jobs run independently of browser sessions when required. Source presence alone does not mean a worker executes.
- Do not enable disabled workers until owner policy is established and explicit approval received.

## Evidence and limits

Separate source/config inspection, live operational observation, and inferred risk. State commands/tools actually used and side effects avoided. Never invent resource metrics, deployment results, backups, service health, or infrastructure status.

Docker/container-specific checks are in `docker-container-audit-checklist.md`. Image builds, image pulls, and container lifecycle or resource changes are not read-only diagnostics and require explicit scoped approval.
