# BCC-V2-DEV-072B operational and acceptance guide

This is a proposal/checklist for the existing local application only. It does
not authorize credential changes, account creation, database changes, remote
TV service requests, or production activity.

## 1. Local configuration

Keep the existing frontend on `127.0.0.1:5173`, backend on
`127.0.0.1:3100`, and existing PostgreSQL database
`bridecity_connect_v2_dev` on port `5432`. Keep
`BCC_DISABLE_CONFERENCE_LIFECYCLE=true`. Do not add a second database or
service instance.

| Variable | Configuration location | Source and handling |
| --- | --- | --- |
| `LIVEKIT_API_KEY` | `backend/.env` | Obtain the existing authorized development key from the LiveKit service owner. Backend-only. |
| `LIVEKIT_API_SECRET` | `backend/.env` | Obtain the matching existing authorized development secret from the LiveKit service owner. Backend-only; never put it in `VITE_*` variables, client bundles, logs, or this guide. |
| `LIVEKIT_PUBLIC_URL` | `backend/.env` | Obtain the browser-reachable URL for the authorized LiveKit service. It must match that service's TLS/network configuration. Do not invent a hostname. The backend SDK accepts the configured server URL and normalizes WebSocket schemes for server API calls; the client still needs a browser-reachable endpoint. |
| `CONFERENCE_TV_SERVER_URL` | `backend/.env` | Obtain the existing authorized development TV backend endpoint from its operator. The current backend client restricts its development HTTP target to `bridecity-tv-conference-dev-585o:3205`; confirm that this is the approved local development service before use. Do not probe or contact it as part of this procedure. |
| `CONFERENCE_TV_BACKEND_SECRET_FILE` | `backend/.env` | Absolute path, from the backend process's filesystem view, to a private file containing the existing shared backend credential issued by the TV service operator. Do not copy the value into source, browser configuration, logs, or this document. |
| `VITE_CONFERENCE_TV_WS_URL` | `frontend/.env.development` | Obtain the approved signaling WebSocket address from the TV service operator. The browser client requires `wss://`. This is a public endpoint, not a place for a secret or authentication token. |
| `BCC_GUEST_IDENTITY_SECRET` | `backend/.env` or the already-supported backend secret injection mechanism | Generate a new local secret only after owner authorization. The current implementation requires at least 32 UTF-8 bytes. Do not reuse any account, database, mail, LiveKit, or TV credential. Backend-only. |

### Secret handling and configuration sequence

1. Obtain explicit owner authorization before changing any existing
   configuration. Ask the service owners for the already-authorized LiveKit
   and TV development values; do not generate or guess their service
   addresses or credentials.
2. For `BCC_GUEST_IDENTITY_SECRET`, use a cryptographic random generator to
   create at least 32 random bytes (for example, 32 bytes from OpenSSL's CSPRNG
   encoded as hexadecimal). Write it directly into the protected backend
   secret store or a private backend environment file; do not echo it into a
   transcript, terminal capture, source file, or report. Keep a secure backup
   according to the owner's secret-management policy.
3. Keep the TV backend secret in the file referenced by
   `CONFERENCE_TV_BACKEND_SECRET_FILE`. Restrict read access to the backend
   service identity and authorized operators. Keep backend environment files
   similarly restricted. On WSL/Linux filesystems, use owner-only permissions
   (for example, mode `0600`) and a private parent directory; on the
   Windows-mounted project path, verify the effective Windows ACL because
   POSIX mode bits may not be enforced by the mount configuration.
4. Put only `VITE_CONFERENCE_TV_WS_URL` in the frontend development
   environment. Anything with a `VITE_` prefix is available to browser code.
5. After an authorized change, restart only the relevant existing process:
   backend changes require the existing backend process to reload; frontend
   `VITE_*` changes require the existing Vite process to restart. Do not start
   a second listener or stop PostgreSQL. Preserve the lifecycle-disable
   setting. Use the already-running process supervisor/development session;
   the direct Node 24 package entry points are:

   ```sh
   cd /mnt/c/Users/USER/Downloads/Bride-City-Connect-V2-Complete/backend
   /home/bridecitytv/.nvm/versions/node/v24.22.2/bin/node node_modules/tsx/dist/cli.mjs src/server.ts
   ```

   ```sh
   cd /mnt/c/Users/USER/Downloads/Bride-City-Connect-V2-Complete/frontend
   /home/bridecitytv/.nvm/versions/node/v24.22.2/bin/node node_modules/vite/bin/vite.js --host 127.0.0.1 --port 5173
   ```

   These are process entry points, not instructions to launch duplicate
   services. In normal development, use the existing watcher/supervisor and
   restart its current process rather than opening another one.
6. Verify only the local services, without printing configuration values:

   ```sh
   curl --fail http://127.0.0.1:3100/health
   curl --fail http://127.0.0.1:3100/health/database
   curl --fail http://127.0.0.1:5173/
   ```

   Media connectivity requires an authorized browser test with two real
   participants. A healthy API or successful token response does not prove
   microphone, camera, TURN, or two-way audio.

### STUN/TURN requirements and current limits

- The existing Director preview and public programme-output WebRTC receivers
  have a hard-coded public STUN server. They do not have a configured TURN
  fallback. This can fail across symmetric NATs, restrictive corporate
  networks, or some mobile networks.
- LiveKit ICE/STUN/TURN availability and credentials must be configured by the
  authorized LiveKit service operator. No additional TURN environment
  variable is currently documented by this application. Do not add one or
  assume the service supports relay until its operator confirms it.
- Test relay-only/cross-network behavior with real approved browser clients
  after TURN is confirmed. Never count local same-network testing as proof of
  cross-network reachability.

## 2. Functional acceptance accounts (procedure only)

No account is created or modified by this guide. Every test account must use
the normal application registration and email-verification flow, with a
unique owner-approved local test mailbox/address.

| Acceptance identity | Authorized provisioning path |
| --- | --- |
| Ordinary member | Register through the existing UI/API, complete the emailed verification link, and use the resulting ordinary account. No platform role is assigned. |
| Moderator | Register and verify as an ordinary member; submit the existing moderator application; have an independent existing administrator or super-administrator review it. Approval assigns `approved_moderator` through the application service. Do not directly insert a role or approve a pending application as a test shortcut. |
| Television Director | Register and verify as an ordinary member; an existing `super_admin` must explicitly grant `tv_director` through the authenticated administration flow. An `admin` cannot grant this role. Confirm the application authorization path before testing. |
| Administrator | Register and verify as an ordinary member; only an existing `super_admin` may grant `admin` through the authenticated administration flow. The administrator must not self-approve or be seeded by direct database edits. |

The existing role API is `POST /api/v1/admin/users/:userId/roles` and requires
an authenticated session plus CSRF protection. Its service enforces the
actor/target hierarchy: `super_admin` may grant managed roles; `admin` may
grant/revoke only `approved_moderator`. Moderator application approval is a
separate reviewed workflow at
`POST /api/v1/admin/moderator-applications/:applicationId/review`. Do not
reuse existing user accounts or change existing roles to create test
identities.

## 3. Central conference permission policy proposal

Platform roles (`super_admin`, `admin`, `approved_moderator`, `tv_director`)
authorize platform operations only. They do not imply any conference-room
participant permission. Conference permission comes from an admitted
participant record, its legacy role, and explicit room-scoped moderator
overrides. The proposal migration does not change the existing role
constraint.

| Effective conference role/capability | Legacy mapping | Visibility | Publish audio / video / screen | Subscribe to media | Group read / send | Private send / receive | Individual call | Vote / judge | Room authority |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Moderator | `moderator` | Visible | Yes / Yes / Yes | Yes | Yes / Yes | Yes / Yes | Yes | Manage exercises; cast only with explicit voter capability |
| Invisible Observer | Explicit opt-in from legacy `observer`; never inferred | Hidden only if the approved LiveKit server and application presence filters support it | No / No / No | Yes, subject to server subscription policy | No / No | No / No | No | No by default | None |
| Visible Observer | `observer` by default | Visible | No / No / No | Yes | No / No until approved | No / No until approved | No until approved | No by default | None |
| Participator | `speaker` and `participant` | Visible | Yes / Yes / Screen sharing requires explicit permission | Yes | Yes / Yes | No / No until approved | No until approved | No by default | None |
| Visitor | New effective policy, not a database role | Visible | No / No / No | Yes, receive-only | No / No | No / No | No | No | None |
| Voter | Explicit capability overlay; not a new admission or platform role | Inherits base role | Inherits base role | Inherits base role | Inherits base role | Inherits base role | Inherits base role | Vote only in explicitly eligible exercises; no judging | None |
| Judge | Explicit capability overlay; not a new admission or platform role | Inherits base role | Inherits base role | Inherits base role | Inherits base role | Inherits base role | Inherits base role | Judge only in explicitly eligible exercises; no voting | None |

**Backward-compatible mapping:** `moderator → Moderator`,
`speaker → Participator`, `participant → Participator`, and `observer →
Visible Observer`. Legacy records are interpreted by policy code; no role
rewrite is required. `Invisible Observer`, `Visitor`, `Voter`, and `Judge`
must not be granted implicitly. Voter/Judge are proposed orthogonal
capabilities, not new admission roles. New grants and the proposed defaults
remain subject to owner approval.

**Enforcement design:** one backend policy function computes the effective
permission set from the current admission, room policy, legacy role, and
active room-scoped overrides. Every API checks that policy. Token issuance
uses the corresponding LiveKit grants; permission revocation updates the
connected participant through supported server APIs and revokes older token
timestamps where supported. Admission remains valid when only a media right
is revoked; reconnect issues a fresh restricted token. Chat, private calls,
votes, and judging are independently authorized server-side. A targeted
LiveKit data packet or a hidden button is not authorization.

Invisible-observer handling requires all of: server-side participant-list
filtering, server-side presence/event filtering, no participant-identifying
group-message delivery, a verified LiveKit `hidden` implementation for the
authorized server version, and tests for reconnect/removal/media events. The
installed SDK exposes a `hidden` grant, but that alone does not establish
complete invisibility. Until the service behavior is verified, do not claim
this role is invisible or grant it.

**Policies requiring owner decisions before implementation:** whether
observers/visitors may chat, call, or receive group chat; whether participators
may initiate private calls/messages; who may create or publish voting and
judging results; whether moderators may vote/judge; whether exercises are
anonymous, secret, or named; eligible participant selection; single versus
multiple vote selection; result visibility; retention periods; and the
approved invisibility guarantee. Until decisions are recorded, use the
default-deny entries above.

## 4. Communication migration and compatibility notes

The proposed SQL is in
[`../proposals/072B-conference-communication-proposal.sql`](../proposals/072B-conference-communication-proposal.sql).
It is **not applied**. It adds room-scoped permission overrides, group/private
messages, audio/video call sessions, voting/judging exercises, options,
criteria, explicit eligibility, responses, selections, and scores. Composite
foreign keys prevent cross-room references; constraints enforce unique
responses, participant endpoints, statuses, and response scope.

The server must enforce permissions for each read/write and use a transaction
that locks an eligible admission before accepting a response. In anonymous
mode, the response contains only a one-time receipt hash, not an admission ID;
eligibility consumption and response insertion must be atomic. This is
pseudonymity at the data model boundary, not a cryptographic anonymity
guarantee against database owners, application logs, timing correlation, or
collusion. A true unlinkability requirement needs a separately reviewed blind
token design and acceptance criteria.

Before a migration is approved: verify the current database catalog and
existing application DB role; decide whether row-level security can use a
reliable per-request identity context; specify message/call/interaction
retention; load-test the room-scoped indexes; build backend service
authorization and transactional response logic; test migration and rollback
on a disposable schema; and prepare a backup/restore plan. The proposal
deliberately contains no role grants, application DB `GRANT`, or RLS policy
because the existing connection identity/context has not been approved for
those controls. Rollback drops all proposed data and is therefore
data-destructive; export/retention review is required before any rollback.

The proposed data model supplies `expires_at` for messages and calls and
`retention_until` for calls and interaction exercises. It does not choose a
retention duration or implement a deletion worker. The approved duration,
legal holds, audit requirements, and whether message bodies are deleted or
redacted remain owner decisions. After approval, a scheduled backend job
should select expired records in bounded batches, delete parent exercises
only after the response-retention window, and rely on the declared
room-scoped cascades; dry-run counts and audit summaries must not include
message bodies or anonymous response values.

## 4a. TV output coordination limits

The local PostgreSQL advisory lock is now a **global TV-output lock** shared
by the conference prepare/commit/cancel/control route, the authenticated
Director `take-live`/`stop-live` controls, and the conference session
coordinator. This serializes local mutations across room IDs, because all
those entry points can target the same output. Acquisition is non-blocking;
contention returns a conflict. The lock is released in `finally`; an unlock
failure destroys the checked-out connection and returns an explicit
coordination error.

The lock cannot settle an uncertain external result. If the five-second TV
request times out after the service accepted a commit, the local advisory
lock is released but the TV service may still be processing. The backend
returns `outcomeUnknown: true`, makes no automatic retry, and instructs the
Director to reconcile with the authorized TV operator. No locally verified
transition-status/reconciliation endpoint is available. Likewise,
rejecting an old staged transition after another control changes the active
reporter requires the TV service to enforce transition-ID idempotency and
active-source/version checks. These are integration blockers—not local
guarantees—and no TV service was contacted to test them.

## 5. Executable functional acceptance checklist

Mark each item `PASS`, `FAIL`, or `BLOCKED`, recording build/test output or
browser/device evidence. Automated tests do not replace the manual media and
multi-device checks. Do not create test accounts, approve roles, or write
persistent test records until the owner authorizes the account procedure.

| ID | Coverage and execution |
| --- | --- |
| A. Registration, verification, authentication | **Automated:** run the existing authentication regression and backend auth tests; verify invalid credentials, unverified login, session expiry/revocation, CSRF, and cookie attributes. **Browser:** register a dedicated local test identity only after authorization; use the actual verification email and sign in/out on desktop and mobile. |
| B. Administrative management | **Automated:** existing admin role/account/audit tests; assert unauthenticated, non-admin, self-change, and unauthorized role grants fail. **Browser:** an existing authorized administrator reviews applications and audit history. Do not create or promote an administrator without authorization. |
| C. Moderator application and approval | **Automated:** moderator route/service tests, duplicate application and unauthorized/self-review cases. **Browser:** submit as a verified member; have a different authorized reviewer approve/reject; confirm `approved_moderator` is assigned only on approval. |
| D. Programme create/edit/publication | **Automated:** programme validation, authorization, publish, schedule, lifecycle, and existing acceptance tests. Verify draft/publication transitions preserve current rules and `BCC_DISABLE_CONFERENCE_LIFECYCLE=true`; do not test by enabling automatic mutation. |
| E. Conference admission and waiting room | **Automated:** conference security/admission/capacity tests, including concurrent admission attempts, guest-cookie tampering/expiry/scope, moderator ownership, and suspended/cancelled/completed programme rejection. **Browser:** public/private discovery, invitation, member/guest admission, waiting, approve/reject, removal, manual open/terminate. |
| F. Two-way audio and video | **Automated:** token/permission and media-service unit tests only. **Two-device browser:** moderator speaks and participant hears; participant speaks and moderator hears; verify each direction independently, mute/unmute, camera publish/subscribe, audio-only admission, output selection, autoplay gesture, speaking indication, permission denial, interruption, and reconnection. Record actual service/browser versions. |
| G. Screen sharing and moderator permissions | **Automated:** permission-grant/revocation, removal, and LiveKit request tests. **Browser:** test each allowed and denied share, moderator stop, sharing termination, and immediate revocation for an already-connected participant; confirm the participant remains admitted when only media permission is withdrawn. |
| H. Conference-to-TV consent and selection | **Automated:** participant consent, selection, authorization, revocation, and server-side rejection tests. **Browser/service:** use only the authorized development TV service after owner approval; withdraw consent during preview and confirm selection/commit is blocked and existing on-air source remains intact. |
| I. Reporter preview and staged switching | **Automated:** backend TV route/state/lock tests and output-receiver transition tests. **Authorized integration:** verify prepare → ready → commit, cancel, expiry, duplicate retry, concurrent Director operations, failed replacement, old-source continuity, and recovery against the actual TV service protocol. The local fake state-machine tests do not establish remote protocol compatibility. |
| J. Public viewer continuity and reconnection | **Automated:** programme-output reconnect/backoff and stale-event/cleanup tests; Director signalling reconnect must obtain a fresh authorized admission token and reject stale socket messages. **Browser:** disconnect/reconnect viewer signaling and media; switch reporters; background/resume mobile tab; confirm old tracks are cleaned and no stale reporter frame/audio is presented. |
| K. Mobile and desktop | **Browser/device:** test current supported desktop and real iOS/Android devices, landscape/portrait, permissions, audio gesture, screen-share restrictions, keyboard/focus, responsive moderator controls, background/foreground, and network handoff. Emulator-only checks do not prove mobile media behavior. |
| L. Unauthorized operation rejection | **Automated:** unauthenticated, non-owner, wrong-room, expired-session, revoked-consent, unauthorized recipient, stale call, ineligible vote/judging, and forbidden platform-role cases must fail at the backend. Assert no token is issued and no media/presence/message operation executes. |
| M. Cross-network media connectivity | **Manual:** after the LiveKit operator confirms TURN, test separate networks (for example, home broadband and cellular) with two actual clients; record selected ICE candidate type and bidirectional audio/video success. Repeat with restrictive NAT. Do not declare pass based on same-LAN/STUN-only sessions. |
| N. Thirty-minute broadcast endurance | **Manual:** run an authorized development broadcast continuously for at least 30 minutes with a moderator and two reporters/viewers; perform one staged switch, mute/unmute, one controlled network interruption, and browser background/resume. Monitor audio continuity, AV sync, stale tracks, signaling/media reconnection, memory/CPU, and final cleanup. Stop immediately for unauthorized or production routing. |

## 6. Current evidence and blockers

- Backend TV transition route tests use injected authorization and a fake TV
  transition state machine. They test local route decisions, lock behavior,
  expiry checks, duplicate handling, and active-source preservation; they do
  not verify the real TV backend's expiry, readiness, idempotency, or
  cross-room transition ownership contract.
- `DirectorPreviewReceiver` reconnects by obtaining a new CSRF token and
  Director admission token for each new signaling socket; an explicit
  authorization denial stops retries. The reconnection behavior is not proof
  of connectivity to the TV service or of WebRTC recovery.
- The project has not demonstrated authorized LiveKit/TURN service credentials
  or a real TV signaling endpoint in this change. No external service was
  contacted. No browser media session, cross-network call, or 30-minute
  broadcast was performed.
- The existing conference role records remain unchanged. Voter/Judge grants,
  invisible-observer guarantees, communication policies, SQL migration,
  account provisioning, secret changes, and real TV integration require
  explicit owner/service-owner approval.
