# Frontend Audit Checklist

Use the relevant checks for the requested audit mode. This is an adaptable checklist, not a requirement to claim every area was exhaustively tested. Record actual coverage, methods, limitations, and evidence. Do not change application state to complete a check.

## Architecture and coverage

- Identify framework and version, build/development environment, application entry points, route/navigation model, actual pages and workspaces, and their intended purposes.
- Map component boundaries, state management, data flow, authentication and authorization flows, API clients, backend contracts, environment configuration, shared components/design system, styling approach, responsive strategy, and applicable realtime/media integrations.
- Record inspected routes, files, components, workspaces, and safe test methods. Distinguish source inspection from runtime/browser inspection.
- Do not infer the existence or purpose of a page from a name alone. Do not propose an architectural replacement without evidence that the existing structure cannot be improved.

## Functional defects

- Follow key user journeys and inspect controls, route transitions, redirects, forms, validation, conditional rendering, dialogs, dropdowns, loading/empty/error/success states, and refresh/persistence behavior.
- Look for dead or disconnected controls, missing handlers, duplicate actions, incorrect state updates, broken permissions-based visibility, blank screens, infinite loading, race conditions, and stale state.
- Confirm results only with safe, non-mutating tests. Do not submit a form or trigger an action that creates, changes, or deletes data without separate authorization.

## API integration

- Compare frontend endpoints, HTTP methods, headers, credentials, CSRF behavior, query parameters, payloads, response parsing, status handling, and error behavior with available backend routes/contracts.
- Inspect loading/success/failure feedback, duplicate requests, cancellation, retry policy, race handling, environment URLs, and realtime connection/event lifecycle.
- Identify mock data or hardcoded development values that appear to represent production data.
- Separate frontend defects from backend failures, missing/unapplied migrations, unavailable services, and other external blockers. Do not recommend weakening backend authorization or security.

## UI, UX, CSS, and design system

- Evaluate hierarchy, information density, alignment, spacing, typography, color and contrast, buttons, forms, cards, icons, borders, shadows, headers, footers, navigation, branding, empty states, and workspace organization against the project's design direction.
- Inspect tokens and shared components, duplicate or unused rules, hardcoded values, specificity, `!important`, global style leakage, breakpoints, flex/grid behavior, fixed sizing, overflow, positioning, stacking contexts, and hover/focus/active/disabled states.
- Identify misleading visual status, unnecessary elements, and animation that harms clarity or comfort. Suggest system-level consistency only where evidence supports it.

## Responsive design

- If browser tooling is available, check representative widths: 320px, 375px, 390px, 768px, 1024px, 1280px, 1440px, and 1920px, when practical.
- Inspect horizontal scrolling, clipping, overlap, navigation collapse, content order, forms, tables, dialogs, images/video, workspaces, touch-target usability, and portrait/landscape behavior where relevant.
- For each reproduced issue, state the exact viewport and browser/device context available. Do not imply untested widths were verified.

## Content quality

- Inspect user-facing titles, navigation, actions, placeholders, validation, alerts, errors, tooltips, empty states, dialogs, status text, instructions, and accessible names.
- Record exact existing text and recommended replacement for spelling, grammar, capitalization, terminology, duplicated words, misleading messages, and inconsistent naming.
- Preserve intentional brand names and approved specialist terminology.

## Accessibility

- Evaluate applicable WCAG 2.2 Level AA concerns: semantic structure, accessible names, alternative text, labels and instructions, keyboard operation and order, visible focus, traps, contrast, ARIA correctness, form errors, dialogs, live announcements, non-color status, target size, and reduced motion.
- Separate verified violations from issues needing assistive-technology, keyboard, contrast, or other manual verification. Do not state formal conformance or certification based on a limited inspection.

## Performance and lifecycle

- Inspect rendering patterns, expensive work, list rendering, bundle/assets, lazy loading, dependencies, network requests, caching, layout shifts, and initial-render risks.
- Check cleanup for subscriptions, event listeners, timers, WebSockets, and media streams.
- Report measurements only when actually collected with a named method and context. Source-level performance risks are not measured performance results.

## Security and privacy

- Look for exposed credentials or sensitive frontend bundle data, unsafe HTML rendering, XSS risks, token storage, sensitive browser logs, client-only permission assumptions, missing server-side authorization dependencies, unsafe external links, unvalidated input, overly revealing errors, insecure media access, and unauthorized data exposure.
- Never include secret values in findings, examples, screenshots, or saved reports. Describe the affected location and exposure without reproducing the value.
- Do not probe production, bypass controls, or perform intrusive testing under this skill. Recommend separately authorized security testing where necessary.

## Code quality and maintainability

- Inspect relevant duplication, oversized components, dead code, unused imports, TypeScript accuracy, unsafe assertions, `any`, naming, hook usage/dependency arrays, cleanup, hardcoded values, separation of concerns, error handling, shared components, and fragile patterns.
- Report only material, evidenced concerns. Do not advocate rewrites solely based on stylistic preference.

## Mode guidance

- **Full Frontend Audit:** cover each applicable area and state gaps.
- **Quick Frontend Audit:** perform a bounded high-impact pass; state sampling and omissions.
- **UI/UX and CSS Audit:** emphasize interface, CSS, design-system, and responsive evidence.
- **API Integration Audit:** emphasize contracts, request lifecycle, errors, auth boundaries, and external blockers.
- **Accessibility Audit:** focus on accessibility checks; distinguish automated/source evidence from manual testing.
- **Responsive Design Audit:** focus on actual viewport behavior and record tested widths.
- **Spelling and Content Audit:** capture user-facing strings with existing and replacement wording.
- **Performance Audit:** report measured results only when measured; otherwise classify code-evident risks appropriately.
- **Security and Privacy Audit:** keep testing non-intrusive and secret-safe; use the required security review workflow where the environment mandates it.
- **Workspace-Specific Audit:** limit coverage to the named workspace and relevant shared dependencies.
- **Regression Audit:** compare supplied prior IDs/report, classify status per ID, and independently verify claimed resolution.
