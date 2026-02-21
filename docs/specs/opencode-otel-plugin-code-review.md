# Code Review: OpenCode OTEL Metrics Plugin (Review 3)

**Spec reviewed**: `docs/specs/opencode-otel-plugin-spec.md`
**Review date**: 2026-02-21
**Previous reviews**: Review 1 (2026-02-21), Review 2 (2026-02-21)
**Verdict**: REVISE
**Spec compliance**: 45/46 requirements implemented (98%)

## Executive Summary

This is the third adversarial review. The Review 2 major findings -- MAJ-001 (TypeScript strict compilation failures), MAJ-002 (duplicate AssistantMessage interface), and MAJ-003 (missing transport integration tests) -- have all been addressed. TypeScript strict compilation now passes clean (`bunx tsc --noEmit` produces zero errors). The shared `AssistantMessage` interface has been extracted to `src/types.ts`. Integration tests now cover gRPC constructor failure fallback, explicit HTTP transport, and graceful shutdown with mock OTLP server. Test count increased from 215 to 217 (2 new integration tests).

The REVISE verdict is driven by one newly-discovered MAJOR finding: **OTEL SDK `Counter` instruments are monotonically increasing and cannot be reset**, which means the spec requirement to "reset all cumulative counters to 0" on session restart (US1 Acceptance Scenario 10) is not satisfied. After a second `session.created`, token/cost/LOC/edit counters continue accumulating from their previous session's totals, producing inflated values for the new session in cc-top. A second MAJOR finding covers remaining `any` usage in production source files.

| Metric | Value |
|--------|-------|
| Files reviewed | 25 files (14 changed source + 11 supporting) |
| Functional requirements | 45 implemented / 46 total |
| BDD scenarios with tests | 39 covered / 39 total |
| Tasks genuinely complete | 16 verified / 17 claimed |
| Tests passing | 217 pass / 217 total |

| Severity | Count |
|----------|-------|
| CRITICAL | 0 |
| MAJOR | 2 |
| MINOR | 5 |
| OBSERVATION | 4 |
| **Total** | **11** |

---

## Changes Since Review 2

| Review 2 Finding | Status | Evidence |
|------------------|--------|----------|
| MAJ-001: TypeScript strict compilation fails with 10 errors | **FIXED** | `bunx tsc --noEmit` now produces zero errors. All hook callbacks have explicit type annotations. `PluginEvent` discriminated union added. `src/types.ts` shared type created. |
| MAJ-002: Duplicate AssistantMessage interface | **FIXED** | Shared `AssistantMessage` interface extracted to `src/types.ts:6-24`. Both `tokens.ts` and `api.ts` import from `src/types.ts`. |
| MAJ-003: Missing integration tests for transport fallback | **FIXED** | `tests/integration/pipeline.test.ts:492-575` adds gRPC constructor failure fallback test and explicit HTTP transport test using mock OTLP server. |
| MIN-001: Inconsistent event.name attribute | **NOT VERIFIED** | Cannot confirm from changed files. Carried forward. |
| MIN-002: Duplicated lastProcessedId dedup | OPEN | Still present in both `tokens.ts:12` and `api.ts:12`. Intentional defense-in-depth. |
| MIN-003: Missing top-level isSessionActive guard on tool.execute.after/error | **FIXED** | `src/index.ts:165,181` now have `if (!isSessionActive()) return;` |
| MIN-004: `as any` casts on message passing | **FIXED** | `src/index.ts:258` now uses `msg as unknown as AssistantMessage` with shared type |
| MIN-005: Session error `as any` cast | **FIXED** | `src/index.ts:234-239` now uses typed `SessionErrorData` interface |
| OBS-001: Two separate Map structures for permissions | OPEN | Carried forward as observation |
| OBS-002: HTTP fallback port swap only for default | OPEN | Carried forward as observation |
| OBS-003: Well-structured module boundaries | OPEN | Still holds true |

---

## Spec Compliance Matrix

| Requirement | Status | Evidence |
|-------------|--------|----------|
| US1-SC1: Session count on session.created | IMPLEMENTED | `src/session.ts:24-26` |
| US1-SC2: Silent on unreachable endpoint | IMPLEMENTED | `tests/integration/pipeline.test.ts:136-173` |
| US1-SC3a: gRPC default config | IMPLEMENTED | `src/pipeline.ts:108-113`, `src/config.ts:10-17` |
| US1-SC3b: gRPC import failure immediate fallback | IMPLEMENTED | `src/pipeline.ts:58-74` |
| US1-SC3c: gRPC 5s timeout fallback | IMPLEMENTED | `src/pipeline.ts:43-75` |
| US1-SC3d: Post-init gRPC stays on gRPC | IMPLEMENTED | By design (no fallback after init) |
| US1-SC4: Resource attributes | IMPLEMENTED | `src/pipeline.ts:33-41` |
| US1-SC5: Session.id on all telemetry | IMPLEMENTED | `src/attributes.ts:40-43` |
| US1-SC6: No hook output modification | IMPLEMENTED | `src/index.test.ts:393-425` |
| US1-SC7: Standard attributes | IMPLEMENTED | `src/attributes.ts:31-49` |
| US1-SC8: Shutdown forceFlush | IMPLEMENTED | `src/shutdown.ts:4-23`, `src/index.ts:142-150` |
| US1-SC9: No telemetry before session.created | IMPLEMENTED | `isSessionActive()` guards throughout |
| US1-SC10: Session restart resets all counters to 0 | **PARTIAL** | State maps cleared correctly. But OTEL SDK `Counter` objects are monotonic -- `Counter.add()` always increases the running total. Counter values carry over across sessions. See MAJ-001. |
| US1-SC11: Hook callback try/catch | IMPLEMENTED | `src/index.ts:153-292` |
| US1-SC12: package.json unavailable -> "unknown" | IMPLEMENTED | `src/pipeline.ts:22-27` |
| US1-SC13: Malformed endpoint fallback | IMPLEMENTED | `src/config.ts:19-67` |
| US1-SC14: Explicit gRPC falls back on import failure | IMPLEMENTED | `src/pipeline.ts:109-117` |
| US1-SC15: plugin.initialized event | IMPLEMENTED | `src/index.ts:218-229` |
| US2-SC1: Token usage per type | IMPLEMENTED | `src/metrics/tokens.ts:42-54` |
| US2-SC2: Cost metric with model | IMPLEMENTED | `src/metrics/tokens.ts:57-65` |
| US2-SC3: Reasoning tokens | IMPLEMENTED | `src/metrics/tokens.ts:51-53` |
| US2-SC4: Cumulative counters | IMPLEMENTED | Counter.add() inherently cumulative |
| US2-SC5: Skip incomplete messages | IMPLEMENTED | `src/metrics/tokens.ts:33` |
| US2-SC6: Negative cost rejected | IMPLEMENTED | `src/metrics/tokens.ts:58-61` |
| US2-SC7: Error+tokens emits both | IMPLEMENTED | Both emitApiEvents and processTokenMetrics called |
| US2-SC8: Missing token sub-fields default to 0 | IMPLEMENTED | `src/metrics/tokens.ts:46-51` |
| US3-SC1: api_request event | IMPLEMENTED | `src/events/api.ts:31-50` |
| US3-SC2: api_error event | IMPLEMENTED | `src/events/api.ts:52-70` |
| US3-SC3: providerID -> provider | IMPLEMENTED | `src/events/api.ts:42-44` |
| US3-SC4: duration_ms | IMPLEMENTED | `src/events/api.ts:29` |
| US4-SC1-8: Tool events (all) | IMPLEMENTED | `src/events/tools.ts:45-150` |
| US5-SC1-6: Prompt events (all) | IMPLEMENTED | `src/events/prompts.ts:15-62` |
| US6-SC1-4: Permission events (all) | IMPLEMENTED | `src/events/permissions.ts:26-77` |
| US7-SC1-6: LOC metrics (all) | IMPLEMENTED | `src/metrics/loc.ts:30-47` |
| US8-SC1-5: Active time (all) | IMPLEMENTED | `src/metrics/active-time.ts:14-86` |
| US9-SC1-4: Code edit metrics (all) | IMPLEMENTED | `src/metrics/edits.ts:51-72` |
| US10-SC1-8: Configuration (all) | IMPLEMENTED | `src/config.ts:51-116` |
| US11-SC1-3: Session error (all) | IMPLEMENTED | `src/events/session-error.ts:13-34` |

**Compliance score**: 45/46 (98%) -- US1-SC10 is PARTIAL (counter reset not achievable with current Counter approach)

---

## Task Audit

| Task ID | Title | Claimed Status | Verified Status | Details |
|---------|-------|---------------|----------------|---------|
| scaffold-plugin-project | Scaffold project | closed | GENUINELY COMPLETE | All criteria verified |
| implement-config-module | Config module | closed | GENUINELY COMPLETE | All criteria verified |
| implement-otel-pipeline | OTEL pipeline | closed | GENUINELY COMPLETE | All criteria verified |
| implement-session-lifecycle | Session lifecycle | closed | **INCOMPLETE** | Criterion "all cumulative counters are reset to 0" NOT MET -- OTEL SDK Counters are monotonic |
| implement-standard-attributes | Standard attributes | closed | GENUINELY COMPLETE | All criteria verified |
| implement-token-cost-metrics | Token/cost metrics | closed | GENUINELY COMPLETE | All criteria verified |
| implement-api-events | API events | closed | GENUINELY COMPLETE | All criteria verified |
| implement-tool-events | Tool events | closed | GENUINELY COMPLETE | All criteria verified |
| implement-prompt-events | Prompt events | closed | GENUINELY COMPLETE | All criteria verified |
| implement-permission-events | Permission events | closed | GENUINELY COMPLETE | All criteria verified |
| implement-loc-metrics | LOC metrics | closed | GENUINELY COMPLETE | All criteria verified |
| implement-code-edit-metrics | Code edit metrics | closed | GENUINELY COMPLETE | All criteria verified |
| implement-active-time | Active time | closed | GENUINELY COMPLETE | All criteria verified |
| implement-session-error-events | Session error events | closed | GENUINELY COMPLETE | All criteria verified |
| implement-shutdown-flush | Shutdown flush | closed | GENUINELY COMPLETE | All criteria verified |
| wire-hook-callbacks | Wire hooks | closed | GENUINELY COMPLETE | All criteria verified |
| implement-integration-tests | Integration tests | closed | GENUINELY COMPLETE | All criteria verified |

**Task completion**: 16/17 genuinely complete (implement-session-lifecycle INCOMPLETE on counter reset criterion)

### Incomplete Task Details

#### Task implement-session-lifecycle

**Acceptance criteria from task:**
1. "After session.created fires with Session.id='oc-sess-abc', getSessionId() returns 'oc-sess-abc'" -- VERIFIED at `src/session.ts:22`
2. "isSessionActive() returns false before session.created fires" -- VERIFIED at `src/session.ts:33-35`
3. "isSessionActive() returns true after session.created fires" -- VERIFIED
4. "opencode.session.count metric is emitted with value 1 after session.created" -- VERIFIED at `src/session.ts:24-26`
5. "When session.created fires a second time with Session.id='sess-new', getSessionId() returns 'sess-new'" -- VERIFIED
6. **"After second session.created, all cumulative counters are reset to 0"** -- **NOT MET**: The `onSessionReset` callbacks clear `lastProcessedId`, `startTimestamps`, `permissionDecisions`, `intervals`, and `toolStartTimes`. However, the `Counter` objects (`tokenCounter`, `costCounter`, `locCounter`, `editDecisionCounter`, `sessionCounter`) are OTEL SDK instruments with monotonic add-only semantics. There is no `Counter.reset()` API. After session reset, `counter.add(X)` adds X to the already-accumulated total from the previous session.
7. "After second session.created, pending start-timestamp map is empty" -- VERIFIED at `src/index.ts:137-139`
8. "After second session.created, pending permission records are empty" -- VERIFIED at `src/events/permissions.ts:20-23`
9. "After second session.created, last-processed message ID is cleared" -- VERIFIED at `src/metrics/tokens.ts:27-29`, `src/events/api.ts:16-18`

---

## Code Findings

### CRITICAL Findings

None.

---

### MAJOR Findings

#### [MAJ-001] OTEL SDK Counter instruments cannot reset on session restart -- cumulative values carry over

- **Lens**: Correctness
- **File**: `src/metrics/tokens.ts:14-25`, `src/metrics/loc.ts:9-14`, `src/metrics/edits.ts:8-17`, `src/session.ts:11-14`
- **Code** (tokens.ts):
  ```typescript
  tokenCounter = meter.createCounter("opencode.token.usage", { ... });
  costCounter = meter.createCounter("opencode.cost.usage", { ... });

  // On session reset callback:
  onSessionReset(() => {
    lastProcessedId = null;
    // tokenCounter and costCounter are NOT reset -- they retain all accumulated values
  });
  ```
- **Issue**: The spec (User Story 1, Acceptance Scenario 10) states: *"the plugin resets all cumulative counters to 0 ... The `opencode.session.count` metric is emitted with value 1 for the new session."* The OTEL SDK `Counter` is a monotonic instrument -- `Counter.add()` always increases the running total. There is no `Counter.reset()` API in the OpenTelemetry JS SDK. After a session restart, the code clears `lastProcessedId`, `startTimestamps`, `permissionDecisions`, and other state maps, but the `Counter` objects retain their accumulated values.

  **Concrete example**: Session 1 consumes 10,000 input tokens (counter value = 10,000). `session.created` fires again for Session 2. The `session.id` attribute changes. Session 2 consumes 500 tokens, calling `tokenCounter.add(500, { "session.id": "sess-new", type: "input" })`. The counter now holds 10,500 for `type=input`. However, because the `session.id` attribute changed, the OTEL SDK exports this as a new metric series keyed by `{session.id=sess-new, type=input}` with value 10,500. cc-top, seeing 10,500 for the first time on this new key, treats the full 10,500 as the delta for the new session.

  **Note**: The `active_time.total` metric does NOT have this problem because it uses `ObservableCounter` with plugin-controlled internal state (`compactedSeconds` + `intervals`), which IS properly reset via `resetIntervals()`.

- **Impact**: On session restart, cc-top displays inflated token/cost/LOC/edit values for the new session. The first export for a new session would show the sum of all previous sessions' values plus the new session's values.
- **Fix**: Switch `tokenCounter`, `costCounter`, `locCounter`, `editDecisionCounter`, and `sessionCounter` from `createCounter` to `createObservableCounter` with plugin-controlled internal accumulators, following the same pattern already used by `active_time.total` in `src/metrics/active-time.ts:68-86`. Maintain internal running totals that are reset in `onSessionReset` callbacks, and report them in the observable callback:
  ```typescript
  // Example for tokens.ts
  let cumulativeTokens: Record<string, number> = {};

  onSessionReset(() => {
    cumulativeTokens = {};
    lastProcessedId = null;
  });

  const counter = meter.createObservableCounter("opencode.token.usage", { ... });
  counter.addCallback((observableResult) => {
    if (!isSessionActive()) return;
    const attrs = getStandardAttributes();
    for (const [type, value] of Object.entries(cumulativeTokens)) {
      observableResult.observe(value, { ...attrs, type });
    }
  });

  // In processTokenMetrics:
  cumulativeTokens.input = (cumulativeTokens.input ?? 0) + message.tokens.input;
  // etc.
  ```

---

#### [MAJ-002] Remaining `any` usage in production source files

- **Lens**: Correctness / Code Quality
- **Files**: `src/pipeline.ts:47-52,78-79,102`, `src/events/tools.ts:47,56-57,102-103`, `src/events/prompts.ts:25`
- **Issue**: The TypeScript standards require "Never use `any` -- use `unknown`, a specific type, or a generic instead." While Review 2's MAJ-001 (implicit `any` on hook callbacks) was fixed, there are still 12 explicit `any` usages in production source files (not counting test files):
  - `src/pipeline.ts`: 7 instances -- exporter types declared as `any` (lines 47, 48, 51, 52, 78, 79, 102)
  - `src/events/tools.ts`: 4 instances -- `args: any` and `metadata: any` parameters (lines 47, 56, 57, 103)
  - `src/events/prompts.ts`: 1 instance -- `message: any` (line 25)
- **Impact**: Type safety is weakened at module boundaries. Incorrect data shapes passed to these functions would not be caught at compile time.
- **Fix**: For `pipeline.ts`, use the specific exporter interfaces from the OTEL SDK packages (`PushMetricExporter` and `LogRecordExporter`) or at minimum `unknown`. For `tools.ts`, use `unknown` for `args` and `metadata`. For `prompts.ts`, use `unknown` for `message`.

---

### MINOR Findings

#### [MIN-001] Duplicate orphan sweep logic between index.ts and tools.ts

- **Lens**: Overcomplexity
- **File**: `src/index.ts:107-115` and `src/events/tools.ts:37-43`
- **Issue**: Both modules maintain independent start-timestamp maps and orphan sweep functions. `index.ts` maintains `toolStartTimes` for active-time interval tracking and sweeps it in `tool.execute.after`/`tool.execute.error`. `tools.ts` maintains `startTimestamps` for duration calculation and sweeps it independently. Both call `Date.now()` independently for the same tool execution, producing slightly different timestamps.
- **Fix**: Consolidate start-timestamp tracking into `tools.ts` and expose the start time for active-time tracking, or extract a shared `ToolTimingTracker` utility.

---

#### [MIN-002] Duplicate lastProcessedId dedup across tokens.ts and api.ts

- **Lens**: Overcomplexity
- **File**: `src/metrics/tokens.ts:12,35` and `src/events/api.ts:12,25`
- **Issue**: Both modules independently track `lastProcessedId` for message dedup. They are called sequentially from `index.ts:258-259` for the same message. While this provides defense-in-depth, it's redundant since both modules process the exact same message stream in the exact same order.
- **Fix**: Either extract dedup to the call site in `index.ts` (the `message.updated` handler), or document the intentional redundancy.

---

#### [MIN-003] session.error handler always sets error_type to error.name, even when it equals the message

- **Lens**: Correctness
- **File**: `src/index.ts:237-239`
- **Code**:
  ```typescript
  handleSessionError({
    message: error.data?.message ?? error.name ?? "Unknown error",
    type: error.name,
  });
  ```
- **Issue**: When `error.data?.message` is undefined, both `message` and `type` are set to `error.name`, producing redundant attributes on the event (e.g., `error="UnknownError"` and `error_type="UnknownError"`). While not technically wrong, it provides no additional diagnostic value when both attributes have the same content.
- **Fix**: Consider only setting `type` when it differs from the resolved message, or accept this as a minor cosmetic issue.

---

#### [MIN-004] Missing unit tests for edge cases specified in test datasets

- **Lens**: Testing Quality
- **Files**: `src/events/tools.test.ts`, `src/events/prompts.test.ts`
- **Issue**: Several spec-defined test dataset entries lack corresponding unit tests:
  1. **Orphan eviction boundary**: The spec's Dataset (Orphaned Timestamp Cleanup) defines boundary cases at 599,999ms (just under, retain) and 600,001ms (just over, evict). No test verifies the exact boundary.
  2. **Prompt truncation**: While `src/events/prompts.test.ts` covers truncation in the overall test suite (per Review 2 BDD table), the spec's test dataset entry #5 (100,000 character prompt with truncation to 65,536) is worth verifying as a named boundary test.
- **Fix**: Add boundary-condition tests for the orphan eviction threshold and prompt truncation limit.

---

#### [MIN-005] `require()` used for package.json import instead of ESM `import`

- **Lens**: Code Style
- **File**: `src/pipeline.ts:23`
- **Code**: `const pkg = require("../package.json");`
- **Issue**: The project uses ES modules (`"type": "module"`, `module: "ESNext"`). The `require()` call is a CommonJS pattern. With `resolveJsonModule: true` already enabled in `tsconfig.json`, a static `import` of `package.json` would be more consistent with the project's module system.
- **Fix**: Replace with `import pkg from "../package.json"` or `import { version } from "../package.json"`.

---

### Observations

#### [OBS-001] `index.ts` at 297 lines, approaching 300-line soft limit

- **Lens**: Overcomplexity
- **File**: `src/index.ts` (297 lines)
- **Suggestion**: The file is 3 lines under the 300-line soft limit from the TypeScript standards. The type definitions (lines 34-104, ~70 lines) could be extracted to `src/hook-types.ts` to keep the file well within bounds.

---

#### [OBS-002] HTTP fallback port swap only applies to default endpoint

- **Lens**: Correctness
- **File**: `src/pipeline.ts:87-90`
- **Code**:
  ```typescript
  if (endpoint === "localhost:4317") {
    endpoint = "localhost:4318";
  }
  ```
- **Suggestion**: If a user sets `"myhost:4317"` and gRPC fails, the HTTP fallback uses port 4317. This may not be the correct HTTP port for that host. Minor edge case since users with custom endpoints likely know their port configuration.

---

#### [OBS-003] Well-structured module architecture (positive)

- **Lens**: Architecture
- **Suggestion**: The codebase has clean separation: config, pipeline, session, attributes, and per-feature modules for metrics and events. Each module has `_resetForTest()` functions enabling isolated unit testing. The `onSessionReset` callback pattern is an effective coordination mechanism. The `ObservableCounter` pattern for `active_time.total` is the correct OTEL-native approach and should be replicated for other counters (per MAJ-001 fix).

---

#### [OBS-004] Integration test env variable side effects

- **Lens**: Testing Quality
- **File**: `tests/integration/pipeline.test.ts:98-101`
- **Suggestion**: Transport integration tests set `process.env.OTEL_EXPORTER_OTLP_PROTOCOL` and other env vars without restoring them in `afterEach`. This could cause test ordering effects if more tests are added. Consider save/restore pattern in `beforeEach`/`afterEach`.

---

## Test Results

```
bun test v1.3.9 (cf6cdbbb)

 217 pass
 0 fail
 391 expect() calls
Ran 217 tests across 16 files. [792.00ms]
```

| Status | Count |
|--------|-------|
| PASS | 217 |
| FAIL | 0 |
| SKIP | 0 |

### TypeScript Compilation

```
$ bunx tsc --noEmit
(no errors)
```

### Failing Tests

None.

### Skipped Tests

None.

---

## Verdict Rationale

The implementation has resolved all three MAJOR findings from Review 2. TypeScript strict compilation now passes clean. The shared `AssistantMessage` type eliminates the interface duplication risk. Transport fallback integration tests verify gRPC-to-HTTP fallback behavior with a real mock HTTP server. Test count has grown to 217.

However, a newly identified MAJOR issue (MAJ-001) reveals that OTEL SDK `Counter` instruments are monotonically increasing and cannot be reset. The spec explicitly requires "all cumulative counters reset to 0" on session restart (US1-SC10), but `tokenCounter`, `costCounter`, `locCounter`, `editDecisionCounter`, and `sessionCounter` all retain their accumulated values across session boundaries. This causes cc-top to display inflated metrics for new sessions. The fix is straightforward: switch from `createCounter` to `createObservableCounter` with plugin-controlled accumulators (the same pattern already used by `active_time.total`). The remaining `any` usage in production files (MAJ-002) is a type safety gap that should be resolved.

### Recommended Next Actions (Must fix for PASS)

- [ ] Fix [MAJ-001] Switch counters to ObservableCounter with resettable internal accumulators -- `src/metrics/tokens.ts`, `src/metrics/loc.ts`, `src/metrics/edits.ts`, `src/session.ts`
- [ ] Fix [MAJ-002] Replace `any` with specific types or `unknown` in production files -- `src/pipeline.ts`, `src/events/tools.ts`, `src/events/prompts.ts`

### Suggested Follow-up Actions (Improvements)

- [ ] Fix [MIN-001] Consolidate start-timestamp tracking -- `src/index.ts`, `src/events/tools.ts`
- [ ] Fix [MIN-002] Extract or document dedup logic -- `src/metrics/tokens.ts`, `src/events/api.ts`
- [ ] Fix [MIN-004] Add boundary-condition tests for orphan eviction and prompt truncation
- [ ] Fix [MIN-005] Replace `require()` with ESM import -- `src/pipeline.ts:23`
- [ ] Address [OBS-001] Extract type definitions from `src/index.ts` to reduce file size
- [ ] Address [OBS-004] Save/restore env vars in integration tests

Verdict: REVISE

Address these findings before merging:
  MAJ-001: Counter reset on session restart -- `src/metrics/tokens.ts`, `src/metrics/loc.ts`, `src/metrics/edits.ts`, `src/session.ts`
  MAJ-002: `any` in production source files -- `src/pipeline.ts`, `src/events/tools.ts`, `src/events/prompts.ts`

After fixing, re-run:
  /grill-code docs/specs/opencode-otel-plugin-spec.md
