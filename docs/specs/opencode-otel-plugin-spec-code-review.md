# Code Review: OpenCode OTEL Metrics Plugin

**Spec reviewed**: `docs/specs/opencode-otel-plugin-spec.md`
**Task file reviewed**: `.tasks/opencode-otel-plugin.task.json`
**Review date**: 2026-02-21
**Verdict**: PASS
**Spec compliance**: 11/11 user stories implemented (100%)

## Executive Summary

The implementation covers all 11 user stories and their acceptance scenarios. All 217 tests pass with 0 failures across 16 test files. The changeset under review addresses every MAJOR finding from the previous review: negative cost coercion removed from api_request events, SIGINT/SIGTERM shutdown handlers added, orphan sweep added to the index-level toolStartTimes map, and the null guard for `msg.time.created` is now in place. Additionally, the diff adds dedup logic to API events, pre-session guards to permissions/LOC/tools modules, eliminates `any` types from all production code, and adds transport fallback integration tests. Three minor findings and two observations remain -- none affect correctness or spec compliance.

| Metric | Value |
|--------|-------|
| Files reviewed | 30 files (15 changed + 15 unchanged base) |
| User stories | 11 implemented / 11 total |
| Tasks genuinely complete | 16 verified / 16 claimed |
| Tests passing | 217 pass / 217 total |

| Severity | Count |
|----------|-------|
| CRITICAL | 0 |
| MAJOR | 0 |
| MINOR | 3 |
| OBSERVATION | 2 |
| **Total** | **5** |

---

## Spec Compliance Matrix

| Requirement | Status | Evidence |
|-------------|--------|----------|
| US1: Plugin Init & OTEL Pipeline | IMPLEMENTED | `src/pipeline.ts:101-140` (gRPC/HTTP fallback with 5s timeout), `src/index.ts:117-150` (module init, shutdown handlers), `src/session.ts:17-27` (session.created handling) |
| US2: Token Usage & Cost Metrics | IMPLEMENTED | `src/metrics/tokens.ts:32-66` (cumulative counters, lastProcessedId dedup, negative cost rejection, reasoning conditional, missing fields as 0) |
| US3: API Request & Error Events | IMPLEMENTED | `src/events/api.ts:21-71` (api_request with all attributes, api_error with status_code extraction and duration_ms, attempt=0, own lastProcessedId dedup) |
| US4: Tool Execution Events | IMPLEMENTED | `src/events/tools.ts:45-150` (tool_result, duration from startTimestamps, 10min orphan sweep, tool_parameters truncation at 4096, permission correlation via callID) |
| US5: User Prompt Events | IMPLEMENTED | `src/events/prompts.ts:15-62` (prompt_length from TextParts only, 65536 truncation, prompt.id from messageID, session guard) |
| US6: Permission Decision Tracking | IMPLEMENTED | `src/events/permissions.ts:32-77` (ask/replied correlation, allow->accept / deny->reject / other->unknown, silent ignore of unknown IDs, pre-session guard) |
| US7: Lines of Code Metrics | IMPLEMENTED | `src/metrics/loc.ts:30-47` (cumulative counter, safeNumber for undefined/NaN as 0, empty diff guard, zero values emitted per spec) |
| US8: Active Time Tracking | IMPLEMENTED | `src/metrics/active-time.ts:14-86` (interval merging, compaction on export callback, observable cumulative counter, session reset) |
| US9: Code Edit Decision Metrics | IMPLEMENTED | `src/metrics/edits.ts:51-72` (write/edit case-sensitive filter, language extraction from pattern string/array and metadata.path fallback) |
| US10: Configuration & Privacy Controls | IMPLEMENTED | `src/config.ts:51-116` (env var layering, plugin config override, endpoint validation, privacy flags) |
| US11: Session Error Events | IMPLEMENTED | `src/events/session-error.ts:13-34` (error + optional error_type, pre-session guard) |

**Compliance score**: 11/11 (100%)

---

## Previous Review Findings -- Verification

All four MAJOR findings from the previous review (2026-02-21 revision) have been addressed in this changeset:

| Previous Finding | Status | Evidence |
|------------------|--------|----------|
| MAJ-001: api_request coerces negative cost to 0 | **FIXED** | `src/events/api.ts:34` now uses `cost_usd: message.cost` directly |
| MAJ-002: Shutdown only uses beforeExit | **FIXED** | `src/index.ts:148-150` adds `process.on("SIGINT", shutdownOnce)` and `process.on("SIGTERM", shutdownOnce)` with once-only guard |
| MAJ-003: toolStartTimes lacks orphan cleanup | **FIXED** | `src/index.ts:109-115` adds `sweepToolStartTimes()`, called at lines 167-168 and 183-184 |
| MAJ-004: Missing null guard for msg.time.created | **FIXED** | `src/index.ts:260` now checks `msg.time?.completed && msg.time?.created != null` |

---

## Task Audit

| Task ID | Title | Verified Status | Details |
|---------|-------|----------------|---------|
| scaffold-plugin-project | Scaffold TypeScript/Bun plugin project | GENUINELY COMPLETE | package.json has all required OTEL deps, tsconfig.json present, entry point exports Plugin object |
| implement-config-module | Config module for env vars | GENUINELY COMPLETE | resolveConfig covers all env vars, plugin config override, malformed endpoint warning |
| implement-otel-pipeline | OTEL SDK init with gRPC/HTTP fallback | GENUINELY COMPLETE | gRPC try with 5s timeout, import failure catch, HTTP fallback, resource attributes correct |
| implement-session-lifecycle | Session lifecycle with pre-session guard | GENUINELY COMPLETE | session.id captured, session.count emitted, state reset on re-create with onSessionReset callbacks |
| implement-standard-attributes | Standard attributes module | GENUINELY COMPLETE | terminal.type lowercased, model tracked, app.version from package.json, prompt.id from messageID |
| implement-token-cost-metrics | Token/cost cumulative counters | GENUINELY COMPLETE | Dedup via lastProcessedId, negative cost rejection with warning, reasoning conditional, missing fields as 0 |
| implement-api-events | API request/error events | GENUINELY COMPLETE | api_request with model/cost_usd/duration_ms/tokens, api_error with status_code/attempt=0, own dedup, duration_ms on error events |
| implement-tool-events | Tool execution events | GENUINELY COMPLETE | Duration tracking, 10min orphan sweep, tool_parameters truncation at 4096, permission correlation, session reset clears maps |
| implement-prompt-events | User prompt events | GENUINELY COMPLETE | TextPart filtering, 65536 truncation with suffix, prompt.id from messageID |
| implement-permission-events | Permission decision events | GENUINELY COMPLETE | ask/replied correlation, response mapping, silent unknown ID ignore, pre-session guard, callID storage for tool correlation |
| implement-loc-metrics | Lines of code cumulative metrics | GENUINELY COMPLETE | Counter.add for cumulative, safeNumber for undefined/NaN, empty diff early return, zero values emitted |
| implement-code-edit-metrics | Code edit decision metrics | GENUINELY COMPLETE | Case-sensitive write/edit filter, language from pattern (string/first array element) and metadata.path |
| implement-active-time | Active time with interval merging | GENUINELY COMPLETE | Merge algorithm correct, compaction into cumulative seconds, observable counter callback, session reset |
| implement-session-error-events | Session error event emission | GENUINELY COMPLETE | error + optional error_type attributes, pre-session guard, ERROR severity |
| implement-shutdown-flush | Graceful shutdown with forceFlush | GENUINELY COMPLETE | forceFlush on both providers, errors caught and logged, does not propagate |
| wire-hook-callbacks | Wire all hooks into entry point | GENUINELY COMPLETE | All hook types registered with try/catch, plugin.initialized emitted after session.created, session guard on all hooks, permission decision recorded for tool correlation |
| implement-integration-tests | Integration tests with mock OTLP | GENUINELY COMPLETE | Transport tests with mock server, content tests with in-memory exporters, fallback tests with mocked gRPC, shutdown flush test |

---

## Code Findings

### CRITICAL Findings

None.

### MAJOR Findings

None.

### MINOR Findings

#### [MIN-001] Duplicate orphan sweep logic between index.ts and tools.ts

- **Lens**: Overcomplexity
- **File**: `src/index.ts:109-115` and `src/events/tools.ts:37-43`
- **Issue**: The `sweepToolStartTimes` function in `index.ts` duplicates the `sweepOrphans` function in `tools.ts`. Both use the same 10-minute TTL constant (`ORPHAN_TTL_MS = 600_000`) and identical iteration-and-delete logic. They sweep different maps for different purposes (active-time intervals vs. tool-result durations), so both are functionally necessary. The duplication is in the sweep function itself.
- **Impact**: If the TTL changes, it must be updated in two places.
- **Fix**: Extract the sweep logic into a shared utility function in a common module, or have `tools.ts` export its sweep function and TTL constant for reuse.

#### [MIN-002] `src/index.ts` is at 297 lines, approaching the 300-line soft limit

- **Lens**: Overcomplexity
- **File**: `src/index.ts` (297 lines)
- **Issue**: The TypeScript standards reference sets a 300-line soft limit (500-line hard limit) for production files. At 297 lines, `index.ts` is at the threshold. The file contains approximately 85 lines of interface/type definitions (lines 34-117) for `ToolInput`, `ToolOutput`, `ToolErrorOutput`, `ChatMessageInput`, `ChatMessageOutput`, `PermissionAskInput`, `SessionErrorData`, `FileDiff`, `MessageInfo`, and `PluginEvent` that could be extracted.
- **Impact**: Adding any new hook type or event will push the file over the limit.
- **Fix**: Extract the hook-related interface types into `src/types.ts` (which already exists and contains `AssistantMessage`). This would reduce `index.ts` to approximately 210 lines.

#### [MIN-003] `handleSessionCreated` emits session.count with model=unknown attribute

- **Lens**: Correctness
- **File**: `src/index.ts:216`
- **Code**:
  ```typescript
  handleSessionCreated(session.id, getStandardAttributes());
  ```
- **Issue**: When `session.created` fires, `getStandardAttributes()` returns `model: "unknown"` since no LLM response has been received yet. The `session.count` metric carries `model=unknown`. Later metrics carry the actual model. In OTEL, metrics with different attribute sets are tracked as separate time series. The initial `session.count` with `model=unknown` creates an orphaned time series that will never be updated.
- **Impact**: Minor. `session.count` is emitted only once per session, so the orphaned time series has minimal resource cost. cc-top uses `session.id` as the primary key, not the metric's attribute set.
- **Fix**: Consider passing a minimal attribute set (just `session.id`) to `handleSessionCreated` instead of full standard attributes. Or accept this as a known benign behavior.

---

### Observations

#### [OBS-001] Test files use `any` extensively

- **Lens**: Testing Quality
- **File**: Multiple test files (46 occurrences across 11 test files)
- **Suggestion**: Production code is `any`-free (verified by grep), which is commendable. Test files use `any` pragmatically for mock creation (`as any` for mock providers, `any` in callback type annotations). While the TypeScript standards say "Never use `any`," this is a lower-priority concern in test code. Consider gradually replacing with typed mocks or `unknown` assertions.

#### [OBS-002] No explicit `@opentelemetry/api` dependency in package.json

- **Lens**: Correctness
- **File**: `package.json:12-23`
- **Suggestion**: The code imports `Counter` from `@opentelemetry/api` (e.g., `src/metrics/tokens.ts:1`). This works via the transitive dependency from `@opentelemetry/sdk-metrics`. Relying on transitive dependencies is fragile -- if the SDK changes its dependency tree, the import could break. Consider adding `@opentelemetry/api` as an explicit dependency.

---

## Test Results

```
bun test v1.3.9 (cf6cdbbb)

 217 pass
 0 fail
 391 expect() calls
Ran 217 tests across 16 files. [691.00ms]
```

| Status | Count |
|--------|-------|
| PASS | 217 |
| FAIL | 0 |
| SKIP | 0 |

### Failing Tests

None.

### Skipped Tests

None.

---

## Verdict Rationale

The implementation is complete and spec-compliant. All 11 user stories are fully implemented. All 16 tasks are genuinely complete with their acceptance criteria verified against actual code. All four MAJOR findings from the previous review have been addressed in this changeset. The code is well-structured with clean module boundaries, consistent error handling patterns (try/catch on every hook, pre-session guards, session reset callbacks), and thorough test coverage (217 tests, 391 assertions).

The three remaining MINOR findings are quality-of-life improvements: (1) consolidating duplicate sweep logic, (2) keeping index.ts under the line limit by extracting types, and (3) a benign attribute bootstrapping issue on session.count. None affect correctness, spec compliance, or runtime behavior.

Notable positive aspects:
- Production code is completely `any`-free after this changeset.
- The shared `AssistantMessage` type extracted to `src/types.ts` eliminates prior duplication between tokens.ts and api.ts.
- The once-only shutdown guard prevents double-flush on overlapping signals.
- The orphan sweep in index.ts mirrors the spec-required 10-minute TTL from tools.ts.

### Recommended Next Actions

- [ ] Consider extracting hook interface types from `src/index.ts` to `src/types.ts` to stay under the 300-line limit -- `src/index.ts:34-117` (MIN-002)
- [ ] Consider consolidating the orphan sweep function between `src/index.ts:109-115` and `src/events/tools.ts:37-43` (MIN-001)

### Suggested Follow-up Actions

- [ ] Add `@opentelemetry/api` as an explicit dependency in `package.json` (OBS-002)
- [ ] Gradually reduce `any` usage in test files (OBS-001)

Implementation verified. Ready for merge.
