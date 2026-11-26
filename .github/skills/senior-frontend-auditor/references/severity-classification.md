# Severity and Evidence Classification

## Primary priority

Assign every issue exactly one primary priority. Priority describes impact, not certainty or audit category.

| Priority | Name | Guidance |
|---|---|---|
| P0 | Critical | Sensitive information exposure; serious security/privacy violation; application cannot start or render; unauthorized access; serious data-loss risk; or complete disablement of an essential workflow. Immediate attention. |
| P1 | High | Important functionality or API integration is broken; essential workspace controls disabled; authentication/authorization flow broken; major feature unusable; serious accessibility barrier; or important mobile workflow broken. Correct before functional acceptance. |
| P2 | Medium | Usability degradation, inconsistent styling, moderate responsive issue, avoidable performance problem, confusing interaction, non-critical functional defect, or significant maintainability concern. Correct before professional release. |
| P3 | Low | Minor spelling/grammar, small alignment/spacing/typography inconsistency, cosmetic defect, or minor code-quality concern. Address during refinement. |
| P4 | Enhancement | Non-defect opportunity to improve visual sophistication, UX, design-system maturity, workflow efficiency, maintainability, or future scalability. |

Use actual user, business, security, accessibility, and release impact. Do not automatically elevate an issue because it is security-related or downgrade it because it is copy or styling. A misleading message may be more severe than a cosmetic typo.

## Evidence status

Assign exactly one status to each finding; this is independent of priority:

- **CONFIRMED** — reproduced by safe browser/diagnostic testing or established by definitive source evidence.
- **PROBABLE** — strong source evidence, but runtime reproduction was unavailable.
- **REQUIRES VERIFICATION** — more access, configuration, or testing is needed to determine whether the suspected defect exists.
- **EXTERNAL BLOCKER** — an unavailable backend, database, service, or infrastructure dependency prevents verification or operation.
- **ENHANCEMENT** — a recommended professional improvement rather than a verified defect; use P4.

Record a separate confidence level of **High**, **Medium**, or **Low**, with a short rationale. Do not present low-confidence speculation as a confirmed defect. If a concern is merely a potential risk, label it accordingly and describe the verification needed.

## Consolidation and ordering

- Maintain one consolidated issue register.
- Group related symptoms under their evidenced primary root cause; do not repeat one underlying defect across categories or workspaces.
- Sort findings P0, P1, P2, P3, P4. Within each tier, rank by security/privacy impact, functional impact, affected users, occurrence frequency, affected workspaces, dependencies, UX impact, and release readiness.
- Assign stable unique IDs such as `FE-001`. In regression audits, preserve previous IDs when comparing the same issue; give new findings new IDs.
- Document when a lower-priority fix is a prerequisite for a higher-priority fix, and reflect the real dependency in the correction roadmap.
- Do not treat a changed source file as proof an issue is resolved. Confirm with appropriate safe evidence.

## Evidence integrity

- Cite exact file and line when available; verify both before reporting. If unavailable, say so rather than inventing a location.
- Distinguish observed behavior, source evidence, hypothesis, and impact.
- Never fabricate reproduction steps/results, screenshots, API payloads/responses, measurements, test outcomes, file names, line numbers, or accessibility compliance.
- Do not reveal secret values. Describe exposure without quoting the secret.
- State when browser/runtime inspection was unavailable and visual conclusions therefore need runtime verification.
