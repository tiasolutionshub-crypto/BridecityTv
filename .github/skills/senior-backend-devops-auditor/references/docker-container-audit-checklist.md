# Docker and Container Infrastructure Audit Checklist

Use this checklist for Docker-focused audits and as a mandatory scope in every Full Backend and DevOps Audit. Search the entire project, including root, frontend, backend, infrastructure, deployment, scripts, and CI/CD. Discover actual filenames and paths; do not assume every example exists. Determine whether each item is active, reserved for deployment/future use, obsolete, or unverified. A file's presence alone does not establish operational use.

## 1. Inventory and safe inspection

Discover existing `Dockerfile` variants (`Dockerfile.dev`, `.prod`, `.production`, environment-specific names), Compose files (`docker-compose.yml/.yaml`, `compose.yml/.yaml`, overrides), `.dockerignore`, Nginx and other reverse-proxy configs, entrypoint/startup/health scripts, container environment/deployment files, and Docker CI/CD workflows.

Read configuration and source statically by default. Image builds, image pulls, starting/stopping/restarting/removing containers, removing images, changing networks/volumes/ports, or deployment are stateful and require explicit scoped approval. Do not use destructive cleanup commands. Redact container environment output, image history, logs, build output, and all secrets.

## 2. Frontend Dockerfiles

- Base image and Node/runtime version match project and framework requirements (React/Vite/TypeScript or actual stack); reproducible lockfile installation (`npm ci` or ecosystem equivalent); correct working directory, copy boundaries, dependency stages, build command and output directory.
- Multi-stage build, dev/prod dependency separation, build cache, build arguments, build-time versus runtime environment, Vite `base`, API and WebSocket URLs, frontend secret exposure, and compatibility with backend/proxy routes.
- Correct static document root, SPA history fallback, MIME/static assets, startup command, listening/exposed port, health check, non-root ownership/permissions, dev hot reload/volume behavior, and production optimization.
- Detect successful image builds that still serve blank pages, broken assets, unusable routing, or incorrect API/realtime configuration.

## 3. Backend Dockerfiles

- Runtime version, dependency/lockfile installation, TypeScript compilation, actual entry point and production start command; runtime-only dependencies and necessary system packages.
- Environment validation and secret handling; DB connectivity/configuration; FFmpeg/FFprobe and other required integration dependencies; storage paths/permissions; working directory and health/readiness checks.
- Signal forwarding, process management, graceful shutdown, worker registration/initialization and lifecycle policy; migration execution only when explicitly intended and safely sequenced.
- Avoid unnecessary development tools and build artifacts in production images while retaining native/runtime requirements. Verify container behavior against approved architecture rather than assuming a Dockerfile is used.

## 4. Compose and orchestration

- Services, dependency and readiness conditions, health checks, names, networks/service DNS, internal vs host port mappings, volumes and persistence, media storage protection, environment inheritance, secret handling, resource limits, restart policy, profiles and dev/prod isolation.
- Frontend↔backend, backend↔database, external integrations, and worker connectivity; incorrect `localhost` use inside containers; conflicting ports/hostnames; missing networks; unnecessary public ports; duplicate/unnecessary services; circular dependencies.
- Detect volume mounts that shadow built assets or source, persistence/data-loss risks, duplicate infrastructure, and configuration that differs between dev/prod. Do not recommend competing services where existing infrastructure can be corrected.

## 5. Nginx and reverse proxies

- Static document root, SPA fallback/direct nested-route refresh, base-path compatibility, asset paths/MIME/cache/compression, security headers, errors, request-size limits, timeouts, streaming and TLS.
- API routing and auth redirects to actual backend service/port; WebSocket proxy and upgrade headers; CORS behavior; media/stream forwarding.
- Trace request path from browser through proxy to registered backend route. Identify configurations causing refresh 404s, blank pages/missing assets, broken API/auth/WebSocket/media, or dev/prod routing mismatch. Do not test or change production routing.

## 6. Environment lifecycle and cross-layer consistency

Trace each relevant value:

**Declaration → build argument → Dockerfile stage/image/bundle → Compose/runtime injection → application config → active consumer**

Distinguish build-time frontend values from container runtime variables; runtime variables generally cannot rewrite an already-built static bundle. Check variable names, required/optional status, environment-file paths, conflicts, unused declarations, Vite exposure, secret leakage, API/WebSocket URLs, service DNS names, ports, and dev/prod crossover.

Cross-check Docker runtime versions, startup commands, ports/listen addresses, health endpoints, frontend API configuration, backend route registration, proxy paths, database config/schema, storage paths, external dependencies, and worker lifecycle policy against source and approved system design.

## 7. Container security

- Root/non-root, privileged mode, Linux capabilities, Docker socket exposure, host networking, admin ports, filesystem writability, user IDs, volume ownership, network segmentation/egress, image provenance/base-image trust and age, vulnerable/unnecessary packages.
- Hardcoded credentials and secrets in Dockerfile, build args, layers, logs, Compose/env files, image history, registry, or runtime output. Never reproduce values.
- `.dockerignore` coverage for secret `.env` files, keys, credentials, backups, protected media, `.git`, local artifacts, dependencies/build output where appropriate.
- Untrusted contexts, broad COPY instructions, sensitive files copied into images, exposed ports, excessive permissions, health-check leakage, TLS/proxy security.
- Image pulls/scans/builds are not automatically read-only; use only approved safe static analysis unless the user specifically authorizes an operation.

## 8. Performance and unnecessary infrastructure

- Actual image size and layer/build-cache efficiency only if measured safely; context size, dependency installation, multi-stage opportunities, duplicate packages, startup latency, static-asset delivery, CPU/memory, resource limits, redundant containers/processes.
- Avoid recommending a smaller/different base image without checking native libraries, FFmpeg/media requirements, compatibility, security, and runtime behavior. Do not invent measurements.
- Identify obsolete Dockerfiles, duplicate configs, unused Compose services, redundant stages/dependencies, unused args/env, obsolete scripts/proxies, unused networks/volumes, and duplication. Check references, deployment workflows, recovery, and future approved use before recommending removal. Never delete or prune without explicit authorization.

## 9. Priority, evidence, and report

Use the common P0–P4 classification and confidence/evidence statuses; do not invent Docker-specific priorities. Consolidate findings in the primary register using unique `DOCKER-001` IDs, sorted with all other findings.

Every Docker finding includes priority, exact file/line where available, affected container/service, evidence and verification status, root cause, operational impact, security implications, recommendation, proposed config/code where useful, risks, complexity, dependencies, acceptance criteria, and approval requirement.

Include in the report:

### Docker configuration inventory

| File | Location | Purpose | Environment | Active usage | Status |
|---|---|---|---|---|---|

### Container service inventory

| Service | Image | Port | Dependencies | Health | Operational status |
|---|---|---|---|---|---|

### Docker environment-variable inventory

| Variable | Build/runtime | Required | Declared | Consumed | Status |
|---|---|---|---|---|---|

Merge defects into the existing consolidated priority-stacked issue register. State what was only source-inspected versus runtime-verified and list Docker operations not performed due to approval boundaries.
