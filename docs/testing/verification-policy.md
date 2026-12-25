# Fast development verification

Owner decision, 2026-10-23: CI and repeated full-suite waiting must not block development handoff.

- Run focused local tests for changed behavior, relevant edges and shared consumers; compile/typecheck touched code.
- Record the result, push the PR and finish the handoff. Remote CI runs in the background; do not wait or repeatedly poll it before reporting completion.
- Run affected tests once after the final fix. Repeat only for a demonstrated flaky/concurrency issue or release requirement.
- Full Playwright runs are for releases, substantial cross-cutting changes or explicit requests. A full run plus focused repair/rechecks is valid evidence when app source is unchanged; report failures and recovery honestly.
- Documentation-only pushes skip CI. Otherwise CI runs lint, types, units, the dependency audit (also weekly on a schedule), a production build and the route-mocked browser specs (`pnpm test:e2e:mocked`, no backend).
- Content is tested once: a lane that passes records a hash of its inputs (`scripts/ci-gate.mjs`), so a merge to `dev`, the release PR and `main` reuse the PR's result and finish in seconds. **Re-run all jobs** or **Actions → CI → Run workflow** runs everything again.
- Coverage is report-only and runs locally (`pnpm test:coverage`), not in CI.
- Preserve branch protection, provider safety, isolated databases and truthful test reporting.

The backend canonical policy is `docs/conventions/09-ci-and-verification.md`. This replaces older blanket requirements to wait for CI or run the complete browser suite twice for every feature.
