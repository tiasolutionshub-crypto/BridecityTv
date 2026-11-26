# Frontend Audit Report Template

Use this structure for delivered audits. Adapt brief/focused audits to their scope, clearly mark omitted sections as not assessed or out of scope, and do not invent evidence. If the user explicitly asks for a saved report, the report itself may be created as the only permitted file-writing action.

# Frontend Audit Report — [Project] — [Date]

**Audit mode:** [mode]
**Scope:** [routes/workspaces/components]
**Auditor:** Senior Frontend Auditor
**Evidence limitations:** [runtime/browser/backend/tool access and other constraints]

## 1. Executive summary

[Overall frontend condition, principal evidence-backed risks, major coverage limits, and release-readiness conclusion.]

## 2. Audit coverage

- **Architecture identified:** [framework/version, entry points, routing, state, API, styling/design system, auth, integrations]
- **Workspaces/routes inspected:** [actual inspected surfaces]
- **Files/components inspected:** [actual inspected paths; do not fabricate]
- **Viewport sizes:** [exact sizes actually tested, or not tested]
- **Methods/tools:** [commands and tools actually used; source, tests, diagnostics, browser]
- **Not inspected / limitations:** [explicit gaps]

## 3. Frontend quality scorecard

Use a 0–100 score only when evidence supports a meaningful assessment. Add a concise rationale and coverage note for every score. Use **Not Assessed** when evidence is insufficient; these are indicative audit judgments, not formal certification.

| Area | Score | Evidence and coverage |
|---|---:|---|
| Functional reliability | [0–100 / Not Assessed] | [evidence] |
| API integration | [0–100 / Not Assessed] | [evidence] |
| UI design | [0–100 / Not Assessed] | [evidence] |
| UX quality | [0–100 / Not Assessed] | [evidence] |
| Responsive design | [0–100 / Not Assessed] | [evidence] |
| Accessibility | [0–100 / Not Assessed] | [evidence; no unsupported conformance claim] |
| Performance | [0–100 / Not Assessed] | [measured evidence or source-only limitations] |
| Security and privacy | [0–100 / Not Assessed] | [evidence; secret-safe] |
| Content quality | [0–100 / Not Assessed] | [evidence] |
| Code maintainability | [0–100 / Not Assessed] | [evidence] |

## 4. Priority summary

| Priority | Total | Confirmed | Probable | Requires verification | External blocker | Enhancement |
|---|---:|---:|---:|---:|---:|---:|
| P0 — Critical | [n] | [n] | [n] | [n] | [n] | [n] |
| P1 — High | [n] | [n] | [n] | [n] | [n] | [n] |
| P2 — Medium | [n] | [n] | [n] | [n] | [n] | [n] |
| P3 — Low | [n] | [n] | [n] | [n] | [n] | [n] |
| P4 — Enhancement | [n] | [n] | [n] | [n] | [n] | [n] |

Use evidence-status columns consistently; never count a finding more than once.

## 5. Consolidated priority-stacked issue register

Sort by priority and impact. Follow the summary table with detailed evidence for each finding.

| Rank | Issue ID | Priority | Workspace | Issue | Verification | Complexity |
|---:|---|---|---|---|---|---|
| [1] | [FE-001] | [P0–P4] | [workspace] | [concise title] | [status] | [Small / Medium / Large / Unknown] |

### [FE-001] — [Issue title]

- **Priority:** [exactly one: P0 / P1 / P2 / P3 / P4]
- **Category:** [functional / API / UI / CSS / responsive / content / accessibility / performance / security & privacy / maintainability]
- **Verification status:** [CONFIRMED / PROBABLE / REQUIRES VERIFICATION / EXTERNAL BLOCKER / ENHANCEMENT]
- **Confidence:** [High / Medium / Low — rationale]
- **Affected page/workspace:** [actual affected surface]
- **Source location:** [exact file and line, if verified; otherwise unavailable]
- **Description:** [specific issue; separate evidence from hypothesis]
- **Supporting evidence:** [observations, relevant source/contracts, test method and actual result]
- **Steps to reproduce:** [safe, repeatable steps; state when runtime reproduction was unavailable]
- **Expected behavior:** [evidence-based expectation]
- **Actual behavior:** [observed or source-established behavior; do not invent]
- **Root cause / suspected root cause:** [evidence-backed cause or clearly labeled hypothesis]
- **User and business impact:** [who is affected, how often, and why it matters]
- **Recommended correction:** [advisory only; do not implement]
- **Dependencies:** [IDs or prerequisite, or None identified]
- **Estimated correction complexity:** [Small / Medium / Large / Unknown]
- **Acceptance criteria:** [observable checks to confirm correction]

Repeat the detailed block for every issue. Do not duplicate one root cause; cross-reference IDs in workspace notes.

## 6. Workspace-specific findings

Organize additional context by actual page, workspace, route, or shared component. Reference issue IDs rather than duplicating findings. Note inspected surfaces with no findings only when they were actually inspected.

## 7. Design-system assessment

Summarize evidence for typography, color/contrast, spacing, component consistency, branding, layout/information density, interaction states, and responsive behavior. Separate observed defects from recommendations and include relevant issue IDs.

## 8. API integration assessment

Summarize verified frontend-to-backend contracts, request/response behavior, auth and error handling, realtime integration, and external dependencies. Clearly distinguish frontend defects from backend/infrastructure blockers. Reference issue IDs.

## 9. Recommended correction roadmap

Keep all recommendations advisory. Respect actual dependencies; reference issue IDs and explain prerequisites.

1. **Phase 1: Critical security and functional recovery** — [P0 and true prerequisites]
2. **Phase 2: High-priority functional and API corrections** — [P1]
3. **Phase 3: Usability, accessibility and responsive corrections** — [relevant P1/P2]
4. **Phase 4: Professional CSS and design-system refinement** — [relevant P2/P3/P4]
5. **Phase 5: Content corrections and cosmetic polishing** — [relevant P3]
6. **Phase 6: Final frontend regression and acceptance testing** — [safe validation plan]

Do not force a finding into a phase that does not match its priority or dependency.

## 10. Release readiness

Choose exactly one:

- **NOT READY**
- **CONDITIONALLY READY**
- **READY FOR FRONTEND ACCEPTANCE**

**Decision rationale:** [evidence, blockers, unresolved findings, and limitations. Do not equate this with backend, security, or overall product certification.]

## 11. Read-only compliance declaration

List the commands and tools actually used. Confirm whether any application files, configuration, database records, services, or environments were modified. Confirm whether any unauthorized action occurred. If no mutation occurred, say so explicitly. Disclose any validation not performed because it would have changed state or exceeded authorized access.
