# BCC-V2-DEV-073E Comprehensive Forensic Audit

Date: 2026-11-26

## A. Executive Summary

The authoritative project remains available on one frontend, one backend and one PostgreSQL
database. The public conference discovery API and authenticated dashboard are operational.
The 073C.1 database activation package is present but unapplied. Communication, interaction,
call, Media Library and playout persistence routes are therefore not operational.

The existing 43-test backend suite remains green. Backend and frontend TypeScript,
authentication regression and Vite build pass. LiveKit and television WebSocket configuration
are absent. No actual media transmission was verified.

No CSS styling phase was started.

## B. Actual System Architecture

- Frontend: React, TypeScript and Vite on `127.0.0.1:5173`.
- Backend: Fastify and TypeScript on `127.0.0.1:3100`.
- Database: PostgreSQL 16 on `127.0.0.1:5432`.
- Database: `bridecity_connect_v2_dev`.
- Runtime: WSL Ubuntu and Node.js v24.22.2.
- Conference lifecycle suppression: `BCC_DISABLE_CONFERENCE_LIFECYCLE=true`.
- Television: existing conference compositor/mixer/bridge and prepared/commit/cancel protocol.

## C. Authoritative Project Inventory

Frontend entry:
- [App.tsx](../frontend/src/App.tsx)
- [main.tsx](../frontend/src/main.tsx)

Key workspaces:
- [ConferenceStudio.tsx](../frontend/src/conferences/ConferenceStudio.tsx)
- [LiveConferenceRoom.tsx](../frontend/src/conferences/LiveConferenceRoom.tsx)
- [ModeratorWorkspace.tsx](../frontend/src/conferences/ModeratorWorkspace.tsx)
- [ProgrammeManagement.tsx](../frontend/src/conferences/ProgrammeManagement.tsx)
- [ProgrammeDirectorWorkspace.tsx](../frontend/src/conferences/ProgrammeDirectorWorkspace.tsx)
- [DevelopmentPublicViewer.tsx](../frontend/src/conferences/DevelopmentPublicViewer.tsx)
- [MediaLibraryWorkspace.tsx](../frontend/src/conferences/MediaLibraryWorkspace.tsx)
- [AdminDashboard.tsx](../frontend/src/AdminDashboard.tsx)
- [ModeratorApplications.tsx](../frontend/src/ModeratorApplications.tsx)

Backend registration:
- [server.ts](../backend/src/server.ts)

## D. Database and Migration Reconciliation

Read-only catalog verification confirmed:
- Database: `bridecity_connect_v2_dev`.
- Existing account: `bridecity_connect_app`.
- Existing conference tables include admissions, rooms, media permissions and moderation events.
- Proposed `conference_permission_overrides`, `conference_group_messages`,
  `conference_interactions`, `conference_call_sessions`, `media_assets`,
  `media_playlists`, `television_schedules` and `television_playout_runs`
  are absent.

Verified frozen package checksums:
- Migration: `864eb29e8da44ae555d9f3ea6c19bf40db4e25c9dbef9dbf3f18923b477efc69`
- Procedure: `9d4295b5423648785ecba830b069ab5d591df485126f2697b5906b0d84930277`
- Acceptance SQL: `57bf36aec0f5940667404a48a26cfe7ed610cea60f2f5e1438904c1d96d4a932`

The migration package was not changed or applied during this audit.

## E. Module Status

### Authentication and navigation
- **AUTOMATED TEST PASSED**: frontend authentication regression.
- **BROWSER FUNCTION VERIFIED**: authenticated dashboard, sign-out navigation and role navigation.
- **SOURCE IMPLEMENTED**: registration, login, password reset, verification and session restoration.
- **DATABASE SUPPORTED**: existing users and platform roles are present.
- Registration and password-reset endpoints require actual browser acceptance for final confirmation.

### Administration and moderators
- **BACKEND REGISTERED**: administration, role assignment and moderator application routes.
- **SOURCE IMPLEMENTED**: administrator and moderator workspaces.
- **PERSISTENCE VERIFIED**: existing roles visible in the authenticated dashboard.
- Bulk user-operation browser acceptance remains to be executed.

### Programme management
- **BACKEND REGISTERED**: creation, editing, scheduling, publishing and lifecycle routes.
- **DATABASE SUPPORTED**: two existing programmes and existing sessions.
- **BROWSER FUNCTION VERIFIED**: Moderator Workspace, Available Programmes and Conference Studio render.
- Automatic conference lifecycle remains disabled.

### Conference discovery and admissions
- **AUTOMATED/HTTP VERIFIED**: public discovery returns HTTP 200.
- **BROWSER FUNCTION VERIFIED**: 073B.3 and 073B.5 are listed.
- 073B.5 is open/live; 073B.3 is closed/scheduled.
- Guest and waiting-room acceptance require separate browser sessions and authenticated moderator
  participation for operational verification.
- **DATABASE SUPPORTED** for existing admission tables.
- Migration-gated room-level permission and communication tables are absent.

### Public group messaging
- **SOURCE IMPLEMENTED**: backend and frontend panel.
- **BACKEND REGISTERED**.
- **NOT DATABASE ACTIVATED**: the route correctly returns HTTP 503.
- Persistence, refresh, sender identity and retention are not operationally verified.

### Private communication
- **SOURCE IMPLEMENTED** only for privacy architecture and prohibited-storage tests.
- **NOT ACTIVATED**: no private message route or private decryption-key storage.
- No genuine E2EE protocol/library or browser key store was found as an activated implementation.
- **BLOCKED**: server and client E2EE acceptance.

### Voting and judging
- **SOURCE IMPLEMENTED**: backend validation and frontend interaction panel.
- **BACKEND REGISTERED**.
- **NOT DATABASE ACTIVATED**: interaction endpoints return HTTP 503.
- Duplicate, concurrency and publication behavior require PostgreSQL acceptance execution.

### Individual calls
- **SOURCE IMPLEMENTED**: call-state service and routes.
- **BACKEND REGISTERED**.
- **CORRECTION COMPLETED**: call initiation and action routes now establish transaction-local
  conference identity context and wrap database operations in one pooled connection transaction.
- **NOT DATABASE ACTIVATED**: call-session table is absent.
- Actual media, ringing and recipient acceptance are not verified.

### Television broadcasting
- **SOURCE IMPLEMENTED**:
  [ConferenceVideoCompositor.ts](../frontend/src/conferences/broadcast/ConferenceVideoCompositor.ts),
  [ConferenceAudioMixer.ts](../frontend/src/conferences/broadcast/ConferenceAudioMixer.ts),
  [ConferenceBroadcastStream.ts](../frontend/src/conferences/broadcast/ConferenceBroadcastStream.ts),
  [ConferenceBroadcastController.ts](../frontend/src/conferences/broadcast/ConferenceBroadcastController.ts),
  [ConferenceTvBridge.ts](../frontend/src/conferences/broadcast/ConferenceTvBridge.ts),
  [DirectorPreviewReceiver.ts](../frontend/src/conferences/broadcast/DirectorPreviewReceiver.ts),
  and [ProgrammeOutputReceiver.ts](../frontend/src/conferences/broadcast/ProgrammeOutputReceiver.ts).
- **BROWSER FUNCTION VERIFIED**: monitor panels render and accurately report unavailable
  television WebSocket configuration.
- **LIVE MEDIA NOT VERIFIED**: no LiveKit or television WebSocket credential/configuration is present.
- Compositor rendering alone is not television transmission.

### Media Library
- **SOURCE IMPLEMENTED**: multipart upload route and frontend workspace.
- **BACKEND REGISTERED**.
- **CORRECTION COMPLETED**: uploaded-file operations now establish transaction-local user
  identity context, and protected deletion checks use one database transaction.
- `@fastify/multipart` is installed.
- **NOT DATABASE ACTIVATED**: Media Library requires `media_assets` and returns HTTP 401/503
  depending authentication and migration state.
- FFmpeg and ffprobe are not available in the current WSL PATH.
- Duration, transcoding and a valid uploaded-file browser workflow are blocked.

### Automated scheduling and playout
- **SOURCE IMPLEMENTED**: schedule models and migration definitions.
- **NOT ACTIVATED**: no playout worker process was found.
- Browser scheduler and one independently running server-side worker remain missing.
- No scheduled transmission was executed.

### Bishop requirements
- **NOT FOUND**: active brand-logo asset.
- **NOT FOUND**: active broadcast-graphics manager.
- **NOT FOUND**: external camera pairing implementation.
- **NOT FOUND**: sermons.vision connector.
- **SOURCE IMPLEMENTED**: public television viewer and existing navigation.
- Simplified registration exists in source but requires browser acceptance.
- Private communication remains intentionally disabled.

## F. Frontend-to-Backend Integration Matrix

| Module | Frontend | Backend | Database | State |
|---|---|---|---|---|
| Authentication | Registered | Registered | Supported | Browser verified |
| Programme management | Registered | Registered | Supported | Source/browser partial |
| Conference discovery | Registered | Registered | Supported | HTTP/browser verified |
| Admission | Registered | Registered | Supported | Browser acceptance pending |
| Group messaging | Registered | Registered | Migration absent | 503 |
| Voting/judging | Registered | Registered | Migration absent | 503 |
| Calls | Registered | Registered | Migration absent | 503 |
| Media Library | Registered | Registered | Migration absent | 401/503 |
| Television WebRTC | Registered | Registered | Existing TV tables absent or external | Configuration absent |
| Private E2EE | Not activated | Not activated | Must remain absent | BLOCKED |
| Playout worker | Not registered | Not registered | Migration absent | BLOCKED |

## G. Security and Privacy Findings

PASS:
- Health endpoints do not expose credentials.
- Session, CSRF and account-status checks are present.
- Frozen migration has no private-message content or private decryption-key tables.
- Migration package checksums match reported values.
- Call and Media Library route operations now use transaction-local database identity context.
- Private group/private routes are disabled and do not create server-side content.

BLOCKED or incomplete:
- Database RLS is not activated.
- Pool identity leakage cannot be accepted until PostgreSQL rehearsal/activation is executed.
- LiveKit credentials and television WebSockets are absent.
- FFmpeg/ffprobe are absent.
- Actual private E2EE protocol and browser key storage are missing.
- Unverified private-room and interaction behavior remains migration-gated.

## H. Actual Tests

Backend:
- Backend TypeScript: PASS.
- Backend regression suite: 43 passed, 0 failed.
- The suite includes permission, call lifecycle, guest identity, TV transition, media container
  and migration-source privacy checks.

Frontend:
- Frontend TypeScript: PASS.
- Authentication regression: PASS.
- Vite build: PASS.

HTTP:
- Public conference discovery: PASS HTTP 200.
- Backend health: PASS HTTP 200.
- Database health: PASS HTTP 200.
- Frontend: PASS HTTP 200.
- Group messages: FAIL operationally, migration gate HTTP 503.
- Interactions: FAIL operationally, migration gate HTTP 503.
- Media Library: FAIL unauthenticated/migration state HTTP 401 or 503.

Browser:
- Authenticated dashboard: PASS.
- Conference Studio: PASS render.
- Television monitor states: PASS accurate unavailable states.
- Live media: BLOCKED.
- Public guest acceptance: BLOCKED from this audit until separate profile testing.

## I. Remaining Blockers

1. Owner-controlled privileged migration rollback rehearsal and final activation.
2. LiveKit API key, secret and public URL.
3. Television WebSocket and backend secret configuration.
4. FFmpeg and ffprobe installation, only if technically approved.
5. Validated E2EE protocol/library and browser device-key implementation.
6. Actual browser acceptance of guest admission, moderator approval, ordinary member recovery
   and conference entry.
7. Independent playout worker and fallback infrastructure.
8. Official Bride City brand asset.
9. Sermons.vision API contract.

## J. Corrections Completed

- Added transaction-local identity context to call initiation/action operations.
- Added account and admission consistency checks for call participants.
- Added transaction-local identity context to Media Library list, upload and delete operations.
- Fixed Media Library delete to use the resolved protected asset path and scheduled-reference
  rejection.
- Preserved migration package files unchanged.

## K. Owner Intervention Package

Execute the migration rollback rehearsal and final activation using the existing corrected
administrator procedure. Supply LiveKit and television credentials through the protected backend
configuration only. Supply an official logo asset. Supply sermons.vision API documentation before
any connector implementation.

## L. Styling and Recovery Readiness

The project is not yet ready for a full professional-CSS implementation without first activating
and accepting the database-backed modules. A controlled styling pass may proceed only after
core broken operational states are resolved; no CSS styling was started during this audit.

## M. 073E.2 Functional Recovery Evidence

Targeted corrections completed after the initial audit:
- [conference-call-routes.ts](../backend/src/conference-call-routes.ts) now wraps call initiation
  and call transitions in transaction-local database context. Caller and callee admissions are
  resolved in the same room and caller/callee account identities are stored separately.
- [media-library-routes.ts](../backend/src/media-library-routes.ts) now wraps Media Library
  reads, uploads and mutations in transaction-local database context. Scheduled media deletion
  rejection and file-protected deletion are performed in the mutation transaction.
- Public conference discovery remains HTTP 200.
- Group-message and interaction routes remain migration-gated at HTTP 503.
- Media Library remains HTTP 401 without authentication and migration-gated for authorized
  moderator access.

## N. Consolidated Owner Intervention Package

### PostgreSQL

Use the owner-only procedure and acceptance files:
- [20261125_073c1a_conference_communication.sql](../backend/migrations/20261125_073c1a_conference_communication.sql)
- [073C1A1-postgresql-migration-procedure.md](../docs/procedures/073C1A1-postgresql-migration-procedure.md)
- [073c1a5-r4-postgresql-acceptance.sql](../docs/acceptance/073c1a5-r4-postgresql-acceptance.sql)

Frozen checksums:
- Migration: `864eb29e8da44ae555d9f3ea6c19bf40db4e25c9dbef9dbf3f18923b477efc69`
- Procedure: `9d4295b5423648785ecba830b069ab5d591df485126f2697b5906b0d84930277`
- Acceptance: `57bf36aec0f5940667404a48a26cfe7ed610cea60f2f5e1438904c1d96d4a932`

No privileged migration command was executed by Copilot.

### LiveKit

Create or recover an authorized development project, then configure only protected backend values:

- `LIVEKIT_API_KEY`
- `LIVEKIT_API_SECRET`
- `LIVEKIT_PUBLIC_URL`

Do not put LiveKit secrets in `VITE_*` variables or chat.

### Television

Configure only the existing backend-local television contracts:

- `CONFERENCE_TV_SERVER_URL`
- `CONFERENCE_TV_BACKEND_SECRET_FILE`
- `VITE_CONFERENCE_TV_WS_URL`

Do not assume `bridecity-tv-conference-dev-585o:3205` is resolvable from WSL. Verify the
authorized service DNS and TCP route first. The public route must not be changed.

### FFmpeg

Install only if the owner authorizes Ubuntu package installation:

```bash
sudo apt-get update
sudo apt-get install --yes ffmpeg
```

Verify:

```bash
ffmpeg -version
ffprobe -version
```

### Remaining owner inputs

- Official Bride City logo asset.
- sermons.vision API specification and authentication contract.
- Credential rotation approval for exposed database, SMTP and guest identity secrets.

## O. Operational Readiness

- Functional database readiness: **BLOCKED** by owner migration activation.
- Live media readiness: **BLOCKED** by absent LiveKit configuration.
- Television transmission readiness: **BLOCKED** by absent TV WebSocket/backend configuration.
- Media processing readiness: **BLOCKED** by absent FFmpeg/ffprobe.
- Private communication readiness: **BLOCKED** by missing E2EE implementation and validation.
- CSS styling readiness: **BLOCKED** until core database-backed workspaces are accepted.
