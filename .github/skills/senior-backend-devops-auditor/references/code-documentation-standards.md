# Backend Code Documentation Standards

Evaluate documentation for accuracy, usefulness, and risk coverage. Recommend missing documentation during audit; do not modify comments, API docs, or other project files without explicit scoped approval.

## Document when significant

- Module responsibility and non-obvious boundaries.
- Public functions/interfaces, controllers, routes, service operations.
- Complex algorithms and business rules.
- Authorization decisions and security-sensitive behavior.
- Transactions, SQL with non-obvious semantics, concurrency/locking/idempotency.
- Background workers, schedules, recovery, retry/timeout behavior.
- External integrations, required configuration, error handling.
- Data lifecycle, retention/deletion, state transitions, important assumptions.

For significant functions, document purpose, parameters, return values, expected errors, preconditions, authorization, DB/external side effects, assumptions, and concurrency as applicable. Use idiomatic language conventions such as JSDoc/TSDoc or the ecosystem equivalent.

## Quality bar

- Explain why the operation exists and important invariants, not merely restate visible code.
- Keep comments synchronized with actual behavior; flag comments that contradict implementation.
- Be concise and omit trivial comments.
- Avoid unexplained magic numbers, commented-out code, sensitive information, secrets, and private user data.
- For APIs/configuration, prefer generated or canonical documentation where appropriate; avoid competing sources of truth.

## Finding format

Use DOC IDs, exact file/line where verified, why the undocumented behavior is significant, risk of misunderstanding, proposed documentation content/convention, dependencies, and acceptance criteria. Separate missing comments from actual logic defects. Any post-approval documentation change requires tests/review appropriate to the file.
