# QA log — accounts, listener engagement and booth console

Date: 2026-10-23. [Frontend PR #142](https://github.com/beansint/wildcat-radio-v2/pull/142), [backend PR #204](https://github.com/beansint/wildcat-radio-v2-backend/pull/204). The paired backend `docs/features/203-account-engagement/qa-log.md` is the canonical cross-repository execution record.

## Environment

Real local Next production build on localhost:3011, actual Nest/Better Auth on localhost:3010, owned PostgreSQL 17 on loopback port 55432, real local ffmpeg/AAC/HLS, local S3 protocol fixtures and actual sockets. Only the external Resend transport is captured. The user deferred sender/key configuration; inbox delivery remains unverified. See [local Playwright setup](../../testing/local-playwright.md).

Final database: `wildcat_account_browser_final_20261023_test`. It was cloned from the clean migrated template and seeded locally after the dependency security update. Previous failing/interrupted fixture databases remain separate. Browser station offset is zero consistently across API, build and fixtures; production-default time unit tests run without that override.

## Verification

| Gate | Result / evidence |
|---|---|
| Lint | Passed, zero errors / six existing warnings; `frontend-patched-lint.log` |
| Types and production build | Passed after Next 16.4.1; `frontend-patched-types.log`, `frontend-security-final-build.log` |
| Units and coverage | 412 tests / 52 files passed with Vitest 4.1.12; `frontend-security-final-coverage.log` |
| Frozen installation / dependency audit | Passed; unfiltered audit has zero findings at every severity; `dependency-final-frozen.log`, `frontend-final-audit.json` |
| Focused real-stack browser paths | 19/19 passed before the final one-class poll layout correction; mobile clipping regression subsequently passed in the rebuilt suite |
| Full Playwright diagnostic run | 323 passed, 4 failed, 4 serial-blocked of 331; `browser-patched-1.json`, retries off |
| Focused recovery | Consolidated 24/24 affected and 331/331 overall, unchanged product source; `browser-recovery.json` (22/24) plus `browser-transition-recovery.json` (7/7) |
| Visual/console evidence | Artifact desktop/light and mobile/dark inspected without overflow; real application screenshots and console guards in browser journeys |
| Workflow policy checks | YAML parsed and 42 dev/main/manual conditions passed across both repos; changed-test ESLint passed |

## Acceptance coverage

| Surface | Golden and edge checks |
|---|---|
| Registration, verification, recovery | Actual generated links captured at provider boundary; signed-in and signed-out returns; cooldown truthfulness; invalid callback; actual password reset revokes previous session |
| Listener submissions | Private statuses; silent Closed; persistent shared quota; end-of-episode refresh; accepted public queue limited to oldest five; reload/reconnect/global player recovery |
| DJ console | Pending count/grouping; Queue/Read/Decline; idempotent Handled; receipt opt-out; independent pauses; staff restriction precedence; Lock this browser preserves broadcast |
| Chat | Listener/booth viewport focus; preserved reading position; keyboard new-message jump; Escape restores focus; mobile composer reachable; poll card cannot clip in long feed |
| Profile / My data | Canonical gender and explicit null clearing; optional consent saved/withdrawn without regrant; handle validation and persistence; one-time age sample; partial age failure remains visible; preference isolation and keyboard save |
| Shared areas | Complete regression suite includes broadcast lifecycle/playback, public content, legal/auth gates, staff/moderation, polling, schedule, notifications and generated API consumers |

## Failed checks retained and repaired

The initial browser work found a nested sticky stage obscuring submission history and a player snapshot gap before acknowledged room admission. Independent review also identified the missing final private-history refresh at episode end. All received regression coverage and scoped fixes.

Rebuilt browser testing exposed animation timing assertions and selectors matching Next's route announcer, plus a CommonJS import mismatch in test cleanup. Normal user interactions remain in the tests; synchronization waits for actual stable state and complete sheet removal. Exact leaked fixture IDs were removed under a local guard, with only their recorded age sample reversed. The next focused run passed all 19.

Visual review then found 48px of poll content clipped by flex shrink. The new mobile geometry regression failed first; `shrink-0` on the poll card preserves its content while the parent scrolls. Final rebuilt verification includes that regression.

The old-version full run was intentionally stopped after CI exposed pre-existing Next advisories. It is not counted as a final pass. The final diagnostic run and focused recovery use the patched dependency set and fresh database. The owner removed the second full-run requirement; see [verification policy](../../testing/verification-policy.md).

## Completion record

Local acceptance is complete: [machine-readable evidence](verification-results.json) preserves the failed full run and passing focused recovery separately. Invalid-verification and sticky-layout assertions were stale; synthetic listener episode fixtures needed the new endpoints. The original DJ race HTTP 400 was not allowlisted; isolated and transition-file rechecks passed, along with the four previously blocked cases.

Prior code CI passed. Final workflow/docs checks run in the background; development handoff does not wait for CI or another full suite. Owned local processes and the mail capture are cleaned at handoff. Provider delivery and physical mobile keyboard behavior remain separate gates. No production deployment is included.

Screenshots from the actual final browser run: [mobile chat](evidence/mobile-chat-focus.png), [DJ history](evidence/studio-history.png), [private listener history](evidence/listener-private-history.png). The first focused recovery was 22/24; the final seven-case transition recheck passed after waiting for the kiosk's current socket rather than the prior listener-page connection. Combined affected coverage is 24/24; both reports remain in verification-results.json.

## Review fixes — 23 October 2026

The two P2 findings from PRs #204/#142 are repaired. Backend verification resend now requires a session; repeated anonymous calls for known/missing addresses produce the same 401 and no mail. Signed-in cooldowns, automatic signup mail and actual account links passed the paired local integration suite (10/10).

Listener/player snapshot reads now use one shared per-episode coordinator. Duplicate events coalesce over 50ms; a change during a read forces a follow-up, and completed results are discarded rather than cached. A 429 retries automatically after 61 seconds, at most twice per job; other failures do not retry. Existing hook cancellation/version guards still reject stale results. Eleven clients and three acceptances now issue 33 reads rather than 132.

Before the fix, four coordinator regressions failed under the extracted uncoordinated behavior. After the fix, 30/30 focused units passed across snapshot requests, presence admission, engagement-state merging and snapshot recovery. The nine coordinator tests passed again after completing the typed API fixture; frontend typecheck and changed-file ESLint passed. Paired API compile also passed. Logs: workspace `.agent/account-engagement/review-{snapshot-green,snapshot-final,web-types,web-lint,auth-green,api-build}.log`. No full browser/unit/integration suites or live provider checks were rerun; the owner authorized focused verification and merge without waiting for CI.

The [focused review-fix ledger](review-fix-results.json) records the source commits and separates this follow-up from the original full-run evidence.

## Broadcast handover follow-up, 2026-12-12

| Case | Result | Evidence |
| --- | --- | --- |
| AC-W1 | Pass | [Kiosk cases](../../../e2e/live-path-kiosk.spec.ts) verify the displayed ID on chat, launch and pin, keyboard submission, 409 feedback, keeping the draft on failure, clearing it on turnover and disabling idle controls. |
| AC-W2 | Pass | [Listener recovery](../../../e2e/realtime-recovery.spec.ts) and kiosk tests deliver previous-show events after turnover. Legacy unscoped poll, hide and topic events trigger a scoped snapshot. |
| AC-W3 | Pass | Held launch and vote responses until after newer socket closures. Listener and booth kept the poll closed and the newer total. Snapshot and live merge tests use the existing one-way closure and increasing vote counts. |

Three browser races and two unit checks failed before the fix. The production build, typecheck, targeted lint, 107 unit checks and 44 route-mocked Chromium cases passed. The kiosk suite now runs with explicit station time and session fixtures.

Four distinct real-stack cases passed on the final focused runs using Chromium, Next, the local API, Socket.IO, FFmpeg HLS and synthetic accounts on disposable PostgreSQL. [Account engagement](../../../e2e/account-engagement.spec.ts) covered queue handling, history, keyboard jump, Escape focus restoration and mobile chat. [Broadcast integrity](../../../e2e/broadcast-integrity-ui.spec.ts) covered reconnect, moderation, pin expiry, voting, closure, two playing tabs, reload and a new episode. The uncounted observer saw 0, 2, 0 and 1 listeners. Fixture cleanup assertions passed.

The initial focus check scrolled an empty 556px placeholder before chat history loaded. A diagnostic rerun measured 2927px after hydration. The test now waits for the seeded message and verifies the actual scroll position before sending. The repaired focus case and extended observer case passed together without retries. Actual Windows booth hardware and cloud delivery remain untested. Roll out the API before web and Studio.

## Studio draft handover, 2026-12-13

| AC-W1 scenario | Result | [Kiosk regression evidence](../../../e2e/live-path-kiosk.spec.ts) |
| --- | --- | --- |
| Handover while writes are pending | Pass | The original case failed because no pending or rejection feedback appeared. Each form now announces its previous outcome separately. Held chat and poll requests returned 409, and the pin succeeded. A new chat submission and all three new drafts survived. |
| Focused chat | Pass | The rejection appeared inside the dialog. Keyboard focus stayed in the composer, and Escape returned it to the focus button. |
| Idle and ambiguous results | Pass | A prior rejection stayed distinct from two unsent drafts. Entering idle cleared all three inputs and disabled submit. A delayed 503 was reported as unconfirmed. |

The production build, typecheck, targeted ESLint and seven focused Chromium cases passed. Four of those passed again with stronger checks for pending and final outcomes, idle state and focus. These races used route-mocked HTTP and Socket.IO on loopback with retries off. No database fixtures or live service calls were needed. Session locking during an outstanding write was not exercised in these cases.

### AC-W1 real handover confirmation, 2026-12-13

[Live contract case](../../../e2e/account-engagement.spec.ts) held only the outgoing network request. Real Studio handoff, keyboard submission, time-out, a different time-in, and the server's 409 confirmed the pending and rejected notices. The next draft retained focus and text. Neither episode had a saved message. The real-stack run used Node 22, local PostgreSQL, Next, Nest and Socket.IO.

### PR #167 handover and moderation review

Three new Chromium regressions failed on d17b59e. Both legacy hide cases retained moderated content when the snapshot endpoint failed. The booth also accepted edits while a write was pending. The repaired code removes a hidden ID immediately, marks any in-flight snapshot and still rejects explicitly mismatched episodes. The studio disables idle editing. A pending chat is read-only and keeps keyboard focus. A new submission clears the previous success status.

On Node 22 the route-mocked suite passed 48/48. After refining keyboard focus, the production build and nine targeted Playwright cases passed, including eight mocked cases and a live 409 across two shows on disposable PostgreSQL with local Nest and Next. The real test waits for the idle panel to disappear before entering the new draft. Focused lint and 108 unit tests passed. A detached TanStack mutation held for 180 ms scheduled 144 zero-delay timers with the old interval and none with the new 30-second interval.

### PR #167 second review

The three new Chromium cases failed at 2bacb7e. Both scoped and legacy hides now survive delayed booth responses and socket replay. Poll fields remain read-only during submission and retain focus after a 409. Validation clears stale success feedback before a request can start. The production build, 51 route-mocked Chromium cases without retries, 108 focused unit checks, targeted lint and typecheck passed on Node 22.24.0.
