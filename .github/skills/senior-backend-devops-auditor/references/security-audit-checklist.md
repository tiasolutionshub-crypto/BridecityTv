# Backend Security and Privacy Audit Checklist

Use secure code review and non-intrusive diagnostics. Do not exploit, disrupt, or probe production. Never reproduce secret values or sensitive user data.

## Identity, access, and sessions

- Authentication, authorization, role/tenant/object-level controls, least privilege, session lifecycle, password hashing, token creation/expiry/revocation, CSRF, CORS, brute-force and rate controls.
- Verify authorization at server-side data/action boundaries and ownership across accounts/tenants. Inspect identity propagation through transactions, pooled connections, workers, and integrations.

## Input, protocol, and data handling

- Validation and output encoding; SQL/command injection; path traversal; SSRF; unsafe deserialization; mass assignment; upload limits/content/type/storage; request size/rate limits; webhook signature/replay protection.
- Sensitive data in storage, logs, errors, responses, backups, caches, analytics, or frontend bundles; encryption, retention/deletion, privacy, media access, and error disclosure.

## Secrets and configuration

- Hardcoded/exposed credentials, unsafe defaults, environment separation, secret injection/access control, accidental logs/artifacts, private keys/tokens. Report only secret names/status/location; never values or a complete connection string. Do not test credentials by authenticating unless separately authorized.
- For container builds, inspect `.dockerignore` and the build context for `.env` secrets, private keys, backups, credentials, protected media, Git metadata, and local artifacts. Consider image layers, build args, build logs, registry exposure, copied files, Compose environment output, image history, and runtime logs. Never print secret values.

## Container and image security

- Check root versus non-root execution, privileged mode, Linux capabilities, Docker socket mounts, host networking, exposed administrative ports, writable root filesystems, volume permissions, network egress/isolation, untrusted/outdated base images, vulnerable/unnecessary packages, and container/image secret exposure.
- Review frontend/backend Dockerfiles, Compose and overrides, entrypoints, health checks, proxies, and CI/CD for security posture. Inspect configuration statically or with safe read-only tooling only; image pulls/builds and container lifecycle actions require explicit approval.

## Database and service boundaries

- DB role privileges, RLS, SECURITY DEFINER/search path, transaction identity, pool leakage, cross-account isolation; external service credentials/scopes, TLS, trust boundaries, outbound calls, administrative interfaces and network exposure.

## Verification and severity

- Identify source evidence and security assumptions; recommend focused, non-destructive validation. Do not conduct intrusive exploitation. Separate confirmed vulnerabilities from potential concerns requiring verification.
- Security fixes must preserve privacy, permissions, and defense in depth. Never weaken authorization or validation as a shortcut. Record impact, affected assets, exploit preconditions only at a safe explanatory level, remediation, and regression acceptance criteria.

Use applicable OWASP API Security and application security principles as assessment references, not as a claim of certification.
