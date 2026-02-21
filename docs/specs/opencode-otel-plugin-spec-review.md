# Adversarial Review: OpenCode OTEL Metrics Plugin

**Spec reviewed**: opencode-otel-plugin-spec.md
**Review date**: 2026-02-21
**Verdict**: REVISE

## Executive Summary

This is the third revision of a detailed specification, and it shows: it is thorough, internally consistent, and addresses many edge cases proactively. However, 5 MAJOR findings remain that will produce incorrect behavior or significant maintenance burden if shipped as-is. The most impactful gaps concern the absence of error-handling specification within hook callbacks themselves (FR-023 states "catch all errors" but no scenario exercises this), the missing specification for `OTEL_LOG_USER_PROMPTS=1` combined with multi-part prompts containing files, and inconsistencies between the gap analysis docs and the final spec that could confuse implementers.

| Severity | Count |
|----------|-------|
| CRITICAL | 0 |
| MAJOR | 5 |
| MINOR | 7 |
| OBSERVATION | 5 |
| **Total** | **17** |

---

## Findings

### MAJOR Findings

#### [MAJ-001] No BDD scenario or test for FR-023 (internal error catching)

- **Lens**: Incompleteness
- **Affected section**: FR-023 ("Plugin MUST catch all internal errors to prevent disrupting OpenCode operation"), Traceability Matrix (FR-023 maps only to `test_silent_failure_on_unreachable_endpoint` and `test_unknown_permission_reply_ignored`)
- **Description**: FR-023 requires the plugin to catch ALL internal errors. But neither the BDD scenarios nor the TDD plan exercise what happens when the plugin's own callback throws (e.g., `message.updated` handler encounters a `TypeError` because `AssistantMessage.tokens` is an unexpected shape beyond just "undefined"). The traceability maps FR-023 to endpoint-unreachable and unknown-permission tests, which test specific happy-error-paths, not the general "any callback can throw" contract. The Integration Boundaries section (OpenCode Plugin System) states: "If a hook callback throws, OpenCode may log the error. The plugin must catch all errors internally to avoid disrupting OpenCode." This is a contract requirement with no test coverage.
- **Impact**: If the plugin throws an unhandled exception in any hook callback (e.g., due to an unexpected data shape from a future OpenCode version), OpenCode may break or log confusing errors. The spec provides no guidance on how errors should be caught (try/catch per callback? global error boundary?) or what should happen (log and continue? disable the failing hook?).
- **Recommendation**: Add a BDD scenario: "Given a hook callback encounters an unexpected runtime error (e.g., TypeError), When the error propagates, Then the plugin catches it, logs a warning internally, and returns without throwing to OpenCode." Add a unit test `test_callback_error_handling` that verifies each hook callback is wrapped in try/catch. Add guidance to FR-023: "Each hook callback MUST be wrapped in a try/catch that logs the error via the plugin's internal logger and returns normally."

---

#### [MAJ-002] prompt text content for multi-part prompts when OTEL_LOG_USER_PROMPTS=1 is unspecified

- **Lens**: Ambiguity
- **Affected section**: User Story 5, Acceptance Scenario 2; BDD Scenario "User prompt event with full text when enabled"
- **Description**: When `OTEL_LOG_USER_PROMPTS=1`, the BDD scenario only shows a single TextPart case: `output.parts: [{ type: "text", text: "Fix the login bug" }]` producing `prompt=Fix the login bug`. The multi-part BDD scenario ("Multi-part prompt counts only TextPart characters") only tests `prompt_length` and explicitly says "no `prompt` attribute is included" because it sets `OTEL_LOG_USER_PROMPTS` to unset. There is no scenario or specification for what `prompt` contains when `OTEL_LOG_USER_PROMPTS=1` AND the parts array contains multiple TextParts interspersed with FileParts. Should it be concatenated? With a separator? Should FilePart paths be included or excluded from the prompt text?
- **Impact**: Two engineers will implement this differently. One may concatenate all TextPart texts with no separator ("Fix this: in the login flow"), another may use newlines or spaces. The prompt text in cc-top will be inconsistent across implementations.
- **Recommendation**: Add an acceptance scenario to US-5: "Given `OTEL_LOG_USER_PROMPTS=1` and `chat.message` fires with `output.parts: [{ type: "text", text: "Fix this: " }, { type: "file", path: "/src/app.ts" }, { type: "text", text: "in the login flow" }]`, Then the `prompt` attribute contains the concatenation of TextPart texts only, joined with no separator: `Fix this: in the login flow`." Add a corresponding dataset entry and unit test.

---

#### [MAJ-003] Inconsistency between gap analysis doc and spec on cost calculation approach

- **Lens**: Inconsistency
- **Affected section**: docs/05-gap-analysis.md vs. User Story 2, Acceptance Scenario 2; Clarifications section
- **Description**: The gap analysis document (`docs/05-gap-analysis.md`) specifies an independent cost calculation using fixed Opus 4.6 pricing (`OPUS_PRICING` constant with per-token rates). It includes a `calculateCost()` function. However, the spec explicitly states: "cost... from `AssistantMessage.cost` (trusted directly, no independent calculation)." The clarification confirms: "Trust AssistantMessage.cost directly. No independent pricing calculation." The gap analysis also assumes `model` is always `claude-opus-4-6`, while the spec correctly handles arbitrary models via `AssistantMessage.modelID`. Additionally, the gap analysis recommends using `claude_code.*` metric names, while the spec uses `opencode.*`. These contradictions in the project's knowledge base will confuse implementers who read the docs/ directory for context.
- **Impact**: An implementer reading the gap analysis before the spec may implement independent cost calculation, use wrong metric prefixes, or hardcode the model. The gap analysis is listed as a spec input document and lives in the same project.
- **Recommendation**: Add a note at the top of `docs/05-gap-analysis.md` stating it is superseded by the spec: "NOTE: This gap analysis was an early exploration document. The final specification (opencode-otel-plugin-spec.md) takes precedence on all design decisions. Key changes: cost is trusted from AssistantMessage.cost (not independently calculated), metric names use `opencode.*` prefix (not `claude_code.*`), and multi-model support is included." Alternatively, move it to a `docs/archive/` folder.

---

#### [MAJ-004] LOC metrics as cumulative counters lack clarity on counter semantics

- **Lens**: Ambiguity
- **Affected section**: User Story 7, Acceptance Scenarios 1-5; FR-012; Metric Temporality section
- **Description**: The Metric Temporality section states all counter metrics use cumulative temporality and the plugin "maintains running totals." FR-012 says "emit `opencode.lines_of_code.count` metrics from `session.diff` events." But the BDD scenarios show values directly from the diff (e.g., diff has 15 additions, metric value is 15). If this is a cumulative counter, should the metric value be the running total of all additions across all diffs in the session? Or is each `session.diff` event treated as a delta that gets accumulated? The BDD scenario "Multiple files summed in single diff" shows summing across files in ONE diff event, but there is no scenario showing what happens when `session.diff` fires twice in a session (e.g., first diff: 15 added, second diff: 10 added -- does the metric emit 25 cumulative, or 10 for the second event?).
- **Impact**: If the implementer emits the diff's raw values rather than cumulative totals, cc-top's delta computation (`PreviousValues` map) will compute incorrect deltas. If a diff reports 15 additions and the next diff reports 10 additions, cc-top expects cumulative values (15, then 25). If the plugin emits (15, then 10), cc-top will compute delta = 10 - 15 = negative, triggering the counter-reset logic and reporting 10 total instead of 25 total.
- **Recommendation**: Add a BDD scenario: "Given a session with a prior `session.diff` that produced 15 additions, When a second `session.diff` fires with 10 additions, Then the cumulative `opencode.lines_of_code.count` metric for `type=added` is 25 (running total)." Add a dataset entry for consecutive diffs. Clarify in FR-012: "The plugin MUST maintain running totals of additions and deletions. Each `session.diff` event adds to the cumulative total, and the metric emission reflects the session total, not the individual diff delta."

---

#### [MAJ-005] No specification for how the plugin reads its own package.json version at runtime

- **Lens**: Incompleteness
- **Affected section**: FR-015, FR-026; User Story 1, Acceptance Scenario 4; Assumptions section ("read from package.json at build time or runtime")
- **Description**: FR-015 requires `service.version` from "plugin's package.json" and FR-026 requires `app.version` as the plugin version. The Assumptions section hedges: "read from package.json at build time or runtime." The spec does not specify which approach to use, and this matters significantly in the Bun runtime context. If the plugin is distributed as an npm package and loaded by OpenCode, the package.json may not be at a predictable path relative to the executing code. Bun's module resolution may complicate runtime package.json reading (e.g., symlinked node_modules, cached packages in `~/.cache/opencode/node_modules/`). A build-time approach (e.g., injecting version via bundler) is different from `require('../package.json')`.
- **Impact**: If the implementer uses runtime `require('./package.json')` or `fs.readFileSync`, the path may be wrong depending on how OpenCode loads the plugin. If a build-time approach is used, the build system must be configured. Either way, this is an implementation decision that will block development if not thought through.
- **Recommendation**: Specify the approach: "Plugin MUST determine its version by importing its own package.json at module scope (e.g., `import pkg from './package.json'`). If the import fails, the version MUST default to `'unknown'`." Add an edge case: "Given the plugin cannot read its package.json, Then `service.version` and `app.version` are set to `'unknown'`." Add a unit test for the fallback.

---

### MINOR Findings

#### [MIN-001] terminal.type mapping is incomplete

- **Lens**: Incompleteness
- **Affected section**: Standard Attributes table; FR-026
- **Description**: The Standard Attributes table says `terminal.type` falls back to "unknown" when `TERM_PROGRAM` is unset, and lists example values ("iterm2", "vscode", "cursor", "tmux", "warp", "or the raw env var value"). But the mapping from env var values to canonical names is not fully specified. Is `TERM_PROGRAM=iTerm.app` mapped to `iterm2`? Is `TERM_PROGRAM=vscode` already lowercase? The BDD scenario shows `TERM_PROGRAM=iTerm2` mapping to `terminal.type=iterm2` (lowercased), but there is no explicit mapping table and no specification of the lowercase normalization rule.
- **Recommendation**: Add a small mapping table or state the normalization rule: "The raw `TERM_PROGRAM` value is lowercased and used directly as `terminal.type`. No other normalization is applied." Add dataset entries for common values: `iTerm.app` -> `iterm.app`, `vscode` -> `vscode`, etc.

---

#### [MIN-002] permission.pattern as array not addressed in language extraction

- **Lens**: Incompleteness
- **Affected section**: User Story 9, Acceptance Scenario 2; FR-014; Hook Payload Reference (permission.ask)
- **Description**: The hook payload reference shows `pattern?: string | Array<string>`. US-9 Acceptance Scenario 2 says "when `pattern` is a string." FR-014 says "from `permission.pattern` (when string containing a file path)." But there is no scenario or specification for what happens when `pattern` is an array of strings (e.g., `["src/a.ts", "src/b.ts"]`). Should the language be extracted from the first element? Should it be omitted? Should it pick the most common extension?
- **Recommendation**: Add: "When `permission.pattern` is an array, extract the language from the first element that contains a file extension. If no element has a file extension, fall back to `permission.metadata.path`."

---

#### [MIN-003] code_edit_tool.decision metric lacks definition of which tool types qualify as "edit/write"

- **Lens**: Ambiguity
- **Affected section**: User Story 9, Acceptance Scenario 3; FR-014
- **Description**: US-9 AS-3 says "non-editing tool (bash, read, glob)" does not emit the metric. US-9 AS-1 says "edit or write tool." But the OpenCode permission system uses `type` values like "write", "read_file", "bash", etc. The spec does not list exhaustively which `type` values are considered "edit/write." Is `type: "edit_file"` an edit? Is `type: "write_file"` different from `type: "write"`? What about a custom tool registered by another plugin?
- **Recommendation**: Specify: "The `opencode.code_edit_tool.decision` metric is emitted when `permission.type` matches `'write'` or `'edit'` (case-sensitive). All other type values are excluded." Alternatively, provide a configurable allowlist.

---

#### [MIN-004] Orphan cleanup threshold may be too aggressive for long-running bash tools

- **Lens**: Incorrectness
- **Affected section**: User Story 4, Acceptance Scenario 6; FR-030; Edge Cases (orphaned tool start timestamp)
- **Description**: The spec acknowledges this risk in both the Edge Cases section and Ambiguity Warnings table: "The 5-minute threshold assumes no single tool execution legitimately exceeds 5 minutes; if this proves false, the threshold should be increased." Long-running bash builds, test suites, or deployments commonly exceed 5 minutes. The spec defers this to implementation but provides no guidance on how to detect the issue or what the increased threshold should be.
- **Recommendation**: Change the default threshold to 10 minutes (600,000ms) with a note: "If tooling analysis reveals common tool executions exceeding this threshold, increase accordingly." Alternatively, make it configurable via an env var (e.g., `OTEL_TOOL_TIMEOUT_MS`). Add a dataset entry for a 7-minute bash execution to demonstrate the concern.

---

#### [MIN-005] No specification for handling `session.diff` events when `session.created` has not yet fired

- **Lens**: Incompleteness
- **Affected section**: User Story 7; FR-012; FR-034
- **Description**: FR-034 says "Plugin MUST NOT emit any telemetry before the `session.created` event fires." But there is no explicit handling for `session.diff` firing before `session.created`. Should the LOC data be dropped? Should it be buffered? The same applies to `permission.ask`, `permission.replied`, and `tool.execute.*` hooks firing before `session.created`. The spec only has a BDD scenario for "No telemetry emitted before session.created" which tests `chat.message`, but no scenario tests pre-session hooks accumulating state (e.g., start timestamps for tools).
- **Recommendation**: Add a BDD scenario: "Given `session.created` has not fired, When `session.diff` fires with diff data, Then no metrics are emitted and the diff data is not accumulated into cumulative counters." Add a clarification: "All hooks that fire before `session.created` MUST be silently ignored. No state (counters, pending maps, timestamps) should be accumulated before a session is active."

---

#### [MIN-006] BDD scenario "Reasoning tokens emitted" uses unqualified metric name

- **Lens**: Inconsistency
- **Affected section**: BDD Scenario "Reasoning tokens emitted as OpenCode extension"
- **Description**: The scenario says "a `token.usage` data point" instead of `opencode.token.usage`. All other scenarios use the fully qualified `opencode.*` prefix. FR-025 requires all metric names use the `opencode.*` prefix.
- **Recommendation**: Change to: "a `opencode.token.usage` data point with `type=reasoning`."

---

#### [MIN-007] Dataset #6 for AssistantMessage Token Mapping has ambiguous "partial token object" behavior

- **Lens**: Ambiguity
- **Affected section**: Test Dataset: AssistantMessage Token Mapping, row 6
- **Description**: Row 6 tests `{ input: 100, output: 50 }` (no cache or reasoning fields) with note "Complete message with partial token object -- missing sub-fields default to 0." But this defaulting behavior is not specified in any FR, acceptance scenario, or BDD scenario. It is only documented in this test dataset note. If `tokens.cache` is undefined, should the plugin use `tokens.cache?.read ?? 0` or should it skip the cache metrics entirely?
- **Recommendation**: Add to FR-004 or create a new FR: "When `AssistantMessage.tokens` sub-fields (`reasoning`, `cache.read`, `cache.write`) are `undefined` or `null`, the plugin MUST treat them as 0." Add a BDD scenario for this edge case.

---

### Observations

#### [OBS-001] Consider specifying maximum prompt text size for OTEL_LOG_USER_PROMPTS

- **Lens**: Inoperability
- **Affected section**: User Story 5, FR-020
- **Suggestion**: Dataset entry #5 shows a 100,000 character prompt. The spec does not cap the `prompt` attribute size. Very large prompts could create oversized OTLP log records. Consider a truncation limit similar to `tool_parameters` (e.g., 65536 characters) to prevent OTLP transport issues.

---

#### [OBS-002] active_time interval list growth is unbounded within a session

- **Lens**: Overcomplexity
- **Affected section**: User Story 8, Algorithm description
- **Suggestion**: The algorithm says "the plugin maintains a sorted list of active intervals and merges overlapping ones on each update." In a very long session (hours of continuous tool use), this list could grow very large if intervals are not merged eagerly. Consider specifying that after merging, fully past intervals can be collapsed into a single cumulative seconds value, keeping only the most recent open interval(s) in the list.

---

#### [OBS-003] The 1000-ID bounded set for message dedup may silently allow duplicates in extreme sessions

- **Lens**: Overcomplexity
- **Affected section**: User Story 2, Acceptance Scenario 5; FR-036; Edge Cases section
- **Suggestion**: The spec explicitly acknowledges this as an "acceptable trade-off for bounded memory." This is a reasonable engineering decision. However, consider whether a simpler approach (e.g., tracking only the last N message IDs where N is much smaller, or just the last message ID since `message.updated` fires sequentially) would suffice without the complexity of a bounded set data structure.

---

#### [OBS-004] Integration test `test_temporality_cumulative_with_cc_top` simulates cc-top logic in tests

- **Lens**: Overcomplexity
- **Affected section**: TDD Plan, test #59
- **Suggestion**: This test verifies that "Mock cc-top receives cumulative values and computes correct deltas across 3+ emissions." Simulating cc-top's PreviousValues delta logic inside plugin tests creates a coupling between the two projects. The plugin's responsibility is to emit correct cumulative values; verifying cc-top's delta computation is cc-top's responsibility. Consider renaming this test to clarify it verifies cumulative emission correctness, not cc-top behavior.

---

#### [OBS-005] Spec references two separate "review 1" and "review 2" but only one review file name

- **Lens**: Inconsistency
- **Affected section**: Spec header ("Reviews addressed: opencode-otel-plugin-spec-review.md (review 1), opencode-otel-plugin-spec-review.md (review 2)")
- **Suggestion**: Both reviews have the same filename. If they were truly separate review cycles, consider naming them `opencode-otel-plugin-spec-review-1.md` and `opencode-otel-plugin-spec-review-2.md` for traceability. If this review file overwrites previous ones, note that the review history is not preserved.

---

## Structural Integrity

| Check | Result | Notes |
|-------|--------|-------|
| Every user story has acceptance scenarios | PASS | All 10 user stories have numbered acceptance scenarios |
| Every acceptance scenario has BDD scenarios | PASS | All acceptance scenarios traced to BDD scenarios |
| Every BDD scenario has `Traces to:` reference | PASS | All BDD scenarios have Traces to back-references |
| Every BDD scenario has a test in TDD plan | PASS | All BDD scenarios mapped to tests in the TDD plan |
| Every FR appears in traceability matrix | PASS | All 39 FRs appear in the matrix |
| Every BDD scenario in traceability matrix | PASS | BDD scenarios referenced via test names in the matrix |
| Test datasets cover boundaries/edges/errors | PASS | 12 datasets with boundary, edge, and error cases |
| Regression impact addressed | PASS | Explicitly states "no regression impact -- new capability" with justification |
| Success criteria are measurable | PASS | All 10 SCs have concrete, measurable criteria (after SC-007 revision) |

---

## Test Coverage Assessment

### Missing Test Categories

| Category | Gap Description | Affected Scenarios |
|----------|----------------|-------------------|
| Error Resilience | No test for plugin callback throwing an exception and being caught | FR-023, all hook callbacks |
| Multi-diff Cumulative | No test for LOC cumulative totals across multiple session.diff events | US-7, FR-012 |
| Version Fallback | No test for package.json read failure | FR-015, FR-026 |
| Pre-session Hook Accumulation | No test for hooks firing before session.created accumulating state | FR-034 |

### Dataset Gaps

| Dataset | Missing Boundary Type | Recommendation |
|---------|----------------------|----------------|
| User Prompt Multi-Part | Multi-part with OTEL_LOG_USER_PROMPTS=1 | Add entry: parts with mixed types, OTEL_LOG_USER_PROMPTS=1, expected concatenated prompt text |
| Token Mapping | Partial token object defaulting | Add explicit coverage for `cache` being undefined (not just sub-fields) |
| File Extension to Language | Array pattern field | Add entry: `permission.pattern = ["a.ts", "b.py"]`, expected language = `ts` (first with extension) |

---

## STRIDE Threat Summary

| Component | S | T | R | I | D | E | Notes |
|-----------|---|---|---|---|---|---|-------|
| OTLP Exporter (gRPC/HTTP) | ok | ok | ok | risk | ok | ok | Telemetry sent over localhost unencrypted. Spec says localhost:4317/4318. If endpoint is configurable to remote hosts, data is in cleartext. |
| Plugin Callbacks | ok | ok | ok | risk | ok | ok | `OTEL_LOG_USER_PROMPTS=1` and `OTEL_LOG_TOOL_DETAILS=1` can expose sensitive data (prompts, file contents, shell commands) in OTLP transport |
| Environment Variables | ok | ok | ok | risk | ok | ok | Plugin reads sensitive config from env vars. No validation that env var values are well-formed URLs. Malformed endpoint could cause unexpected behavior. |
| Resource Attributes | ok | ok | ok | ok | ok | ok | Only OS metadata, no PII |
| Pending State Maps | ok | ok | ok | ok | risk | ok | Unbounded pending start-timestamp and permission maps could be used for memory exhaustion if an attacker can trigger many tool.execute.before without corresponding after events. Mitigated by 5-minute eviction. |

**Legend**: risk = identified threat not mitigated in spec, ok = adequately addressed or not applicable

---

## Unasked Questions

1. **What happens when `OTEL_EXPORTER_OTLP_ENDPOINT` is set to a malformed URL (e.g., "not-a-url", empty string)?** Should the plugin fall back to defaults, throw during init, or silently fail?
2. **What happens when the Bun runtime upgrades and gRPC bindings start working?** The fallback-first design means testing the gRPC path requires specific environment conditions. Is there a way to force gRPC or HTTP for testing?
3. **Should the plugin emit a diagnostic event on startup?** For example, an `opencode.plugin.initialized` event with exporter type (gRPC/HTTP), version, and configuration summary. This would make debugging easier in cc-top.
4. **What happens when `OTEL_EXPORTER_OTLP_PROTOCOL` is explicitly set to `grpc` but the gRPC module fails to import?** Does the fallback to HTTP still occur, or should the plugin respect the explicit protocol choice and fail?
5. **How does `prompt.id` behave for events that are not triggered by user prompts?** For example, if `session.diff` fires asynchronously, is the current `prompt.id` still meaningful? The spec says it is included on "all subsequent events until the next `chat.message`" but some events may not be causally related to the prompt.
6. **What happens when multiple `session.diff` events fire in rapid succession (within a single export interval)?** Are the cumulative totals updated on each event, and only the final total exported on the next interval?
7. **Should the plugin handle `session.error` events?** The OpenCode plugin system lists `session.error` as an available hook, but the spec does not mention it. Should session-level errors be reported as events?

---

## Verdict Rationale

The spec is well-structured and has been significantly improved through two prior review cycles. The structural integrity is solid -- all traceability checks pass. However, MAJ-001 (missing error handling specification for hook callbacks) and MAJ-004 (LOC cumulative counter ambiguity) represent gaps that will produce incorrect runtime behavior. MAJ-002 (multi-part prompt text with privacy enabled) and MAJ-005 (package.json version reading) will block or confuse implementers. MAJ-003 (inconsistent gap analysis) is a documentation hygiene issue that could mislead implementation.

None of these findings are production-incident-at-3-AM severity (hence no CRITICALs), but they will each generate at least one round of "wait, what does the spec mean here?" during implementation.

### Recommended Next Actions

- [ ] Address MAJ-001: Add error handling BDD scenario and guidance for FR-023
- [ ] Address MAJ-002: Specify multi-part prompt text concatenation behavior when OTEL_LOG_USER_PROMPTS=1
- [ ] Address MAJ-003: Add supersession notice to docs/05-gap-analysis.md
- [ ] Address MAJ-004: Add consecutive session.diff BDD scenario and clarify cumulative LOC semantics
- [ ] Address MAJ-005: Specify package.json version reading approach and fallback
- [ ] Address MIN-006: Fix unqualified metric name in "Reasoning tokens" BDD scenario
- [ ] Address MIN-007: Add FR for partial token object defaulting behavior
