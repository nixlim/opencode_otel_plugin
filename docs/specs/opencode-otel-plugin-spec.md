# Feature Specification: OpenCode OTEL Metrics Plugin

**Created**: 2026-02-21
**Revised**: 2026-02-21 (revision 4, post-review 3)
**Status**: Revised
**Input**: Knowledge base in docs/ — OpenCode plugin system, Claude Code OTEL reference, cc-top architecture, hook payload analysis
**Reviews addressed**: opencode-otel-plugin-spec-review.md (reviews 1, 2, 3)

---

## User Stories & Acceptance Criteria

### User Story 1 — Plugin Initialization & OTEL Pipeline (Priority: P0)

A developer installs the plugin into their OpenCode setup and starts a session. The plugin automatically initializes the OpenTelemetry SDK with a 5-second initialization timeout, configures the OTLP exporter with cumulative temporality, and registers all necessary hooks. When the `session.created` event fires, the plugin captures the OpenCode-provided `Session.id`, emits a session count metric, and begins tracking telemetry. Within seconds, cc-top displays a new session entry identified as "opencode". On shutdown, the plugin flushes any buffered telemetry. This is the foundation — without a working OTEL pipeline, no other telemetry can flow.

**Why this priority**: Every other user story depends on the OTEL pipeline being initialized and connected. This is the non-negotiable foundation.

**Independent Test**: Start OpenCode with the plugin loaded while cc-top is running. Verify cc-top shows a new session entry with `service.name: opencode` and a valid `session.id` matching OpenCode's internal session ID.

**Acceptance Scenarios**:

1. **Given** OpenCode is configured with the plugin and cc-top is running on port 4317, **When** the `session.created` event fires, **Then** a `opencode.session.count` metric is emitted via OTLP using the `Session.id` from the event, and cc-top displays a new session entry.
2. **Given** the OTLP endpoint is unreachable (cc-top not running), **When** the plugin initializes, **Then** OpenCode starts normally with no errors or visible impact; the plugin silently drops undeliverable telemetry.
3. **Given** no explicit configuration is provided, **When** the plugin loads, **Then**:
   - (a) It attempts to import and initialize the gRPC OTLP exporter targeting `localhost:4317`.
   - (b) If the gRPC exporter module fails to load (import/require error, indicating Bun runtime incompatibility with native gRPC bindings), the plugin immediately falls back to the HTTP/protobuf exporter on `localhost:4318` without waiting for any timeout.
   - (c) If the gRPC exporter loads successfully but OTEL SDK initialization does not complete within 5 seconds (e.g., hanging connection negotiation), the plugin aborts gRPC initialization and falls back to HTTP/protobuf on `localhost:4318`.
   - (d) If gRPC initialization succeeds, subsequent connection failures to the endpoint are handled by the OTEL SDK's built-in retry/backoff and do NOT trigger a protocol fallback.
   - Default intervals: 5-second metrics, 2-second logs.
4. **Given** the plugin initializes, **Then** all emitted telemetry includes resource attributes: `service.name` ("opencode"), `service.version` (plugin's package.json version), `os.type`, `os.version`, `host.arch`.
5. **Given** the `session.created` event fires with a `Session` object, **Then** the plugin uses `Session.id` as the `session.id` attribute on every metric and event emitted during that session.
6. **Given** the plugin registers hooks, **Then** it does not modify any hook output parameters (strictly passive observer).
7. **Given** all emitted telemetry, **Then** it includes standard attributes `terminal.type` (detected from `TERM_PROGRAM` env var), `model` (last seen `AssistantMessage.modelID`, updated on each completed response), and `app.version` (plugin's package.json version).
8. **Given** OpenCode is shutting down and the plugin's shutdown handler is invoked, **Then** the plugin calls `forceFlush()` on the meter provider and logger provider to export any buffered telemetry before exit.
9. **Given** no `session.created` event has fired yet, **Then** the plugin does not emit any telemetry (no session ID available to attach).
10. **Given** `session.created` fires a second time (OpenCode restart or new session), **Then** the plugin resets all cumulative counters to 0, clears the pending start-timestamp map, clears pending permission records, clears the last-processed message ID, and updates `session.id` to the new `Session.id` on all subsequent telemetry. The `opencode.session.count` metric is emitted with value 1 for the new session.
11. **Given** a hook callback encounters an unexpected runtime error (e.g., `TypeError` from an unexpected data shape), **When** the error propagates within the callback, **Then** the plugin catches it, logs a warning via its internal logger, and returns normally without throwing to OpenCode.
12. **Given** the plugin cannot read its own `package.json` (e.g., file not found, import error), **Then** `service.version` and `app.version` are set to `"unknown"`.
13. **Given** `OTEL_EXPORTER_OTLP_ENDPOINT` is set to a malformed value (e.g., `"not-a-url"`, empty string), **When** the plugin initializes, **Then** it ignores the malformed value, falls back to the default endpoint (`localhost:4317` or `localhost:4318`), and logs a warning.
14. **Given** `OTEL_EXPORTER_OTLP_PROTOCOL` is explicitly set to `grpc` but the gRPC exporter module fails to import, **Then** the plugin still falls back to HTTP/protobuf. Having some telemetry is better than none, regardless of explicit protocol configuration.
15. **Given** the plugin completes initialization (after protocol selection and session.created), **Then** it emits an `opencode.plugin.initialized` event with attributes: `exporter_type` (`"grpc"` or `"http"`), `plugin_version` (from package.json or `"unknown"`), and `endpoint` (the resolved endpoint URL).

---

### User Story 2 — Token Usage & Cost Metrics (Priority: P0)

An observer watching cc-top sees real-time token usage and cost data for an OpenCode session. Token counts are broken down by type (input, output, cache read, cache write) with reasoning tokens as an OpenCode-specific extension. Cost accumulates per session using cumulative counters. This is the highest-value metric for spend monitoring.

**Why this priority**: Token and cost tracking is the primary reason cc-top exists. Without this, the plugin provides no core value to the observer.

**Independent Test**: Ask a question in OpenCode, verify cc-top shows token counts (input, output, cache) and accumulated cost for the session.

**Acceptance Scenarios**:

1. **Given** an active OpenCode session, **When** the LLM completes a response (`message.updated` with a completed `AssistantMessage`), **Then** `opencode.token.usage` metrics are emitted with separate data points for `type=input`, `type=output`, `type=cacheRead`, `type=cacheCreation`, each carrying the correct count from `AssistantMessage.tokens`.
2. **Given** an active session, **When** the LLM completes a response, **Then** an `opencode.cost.usage` metric is emitted with the value from `AssistantMessage.cost` (trusted directly, no independent calculation) and a `model` attribute set to `AssistantMessage.modelID`.
3. **Given** the LLM response includes reasoning tokens (`tokens.reasoning > 0`), **Then** an additional `token.usage` data point with `type=reasoning` is emitted.
4. **Given** multiple LLM responses in a session, **Then** token and cost metrics are emitted as cumulative counters using cumulative temporality (each emission reflects the running total for the session). cc-top computes deltas from these cumulative values using its `PreviousValues` map.
5. **Given** `message.updated` fires for an incomplete/streaming message (`time.completed` is not set), **Then** no token or cost metrics are emitted. The plugin waits for a subsequent `message.updated` for the same `AssistantMessage.id` with `time.completed` set before emitting metrics. The plugin tracks the last processed message ID to prevent duplicate emissions for the same completed message.
8. **Given** an `AssistantMessage.tokens` object has missing sub-fields (`reasoning` is `undefined`, or `cache` is `undefined`, or `cache.read`/`cache.write` are `undefined` or `null`), **Then** the plugin treats those missing values as 0.
6. **Given** `AssistantMessage.cost` is negative, **Then** no cost metric is emitted for that response and the plugin logs a warning internally. The cumulative cost total is not modified.
7. **Given** an `AssistantMessage` has both an `error` field set AND valid `tokens`/`cost` data (partial response with usage data before the error), **Then** the plugin emits BOTH the `opencode.api_error` event AND the token/cost metrics. Tokens were consumed regardless of the error, and cost tracking must remain accurate.

---

### User Story 3 — API Request & Error Event Emission (Priority: P0)

An observer sees individual API request events in cc-top's event stream for each LLM call, including model, token breakdown, cost, and duration. When API errors occur, they appear as separate error events with status code and attempt information. This powers cc-top's latency stats, error rate tracking, model breakdown, and error storm alerts.

**Why this priority**: API request events drive multiple cc-top dashboard features and alert rules. Without them, the observer has aggregate metrics but no per-request visibility.

**Independent Test**: Make a request in OpenCode, verify cc-top's event stream shows the api_request event with model, tokens, cost, and duration.

**Acceptance Scenarios**:

1. **Given** an active session, **When** the LLM completes a response, **Then** an `opencode.api_request` event (OTLP Log Record) is emitted with attributes: `model`, `cost_usd`, `duration_ms`, `input_tokens`, `output_tokens`, `cache_read_tokens`, `cache_creation_tokens`.
2. **Given** the `AssistantMessage` has an error field set, **When** `message.updated` fires, **Then** an `opencode.api_error` event is emitted with attributes: `model`, `error` (message text), `duration_ms`, `status_code` (extracted from `ApiError` type if available, otherwise omitted), `attempt` (set to 0 — the plugin cannot observe retry behavior; 0 signals "unknown attempt number" rather than falsely implying first attempt).
3. **Given** the `AssistantMessage` includes `providerID`, **Then** api_request events include `provider` as an additional attribute.
4. **Given** `duration_ms`, **Then** it is computed from `AssistantMessage.time.completed - AssistantMessage.time.created`.

---

### User Story 4 — Tool Execution Event Emission (Priority: P1)

An observer sees tool execution events showing tool name, duration, success/failure, permission decision correlation, and optionally parameters. This powers cc-top's tool performance stats, top tools ranking, and loop detection alerts.

**Why this priority**: Important for monitoring agent behavior and detecting tool loops, but secondary to cost/token tracking.

**Independent Test**: Trigger a tool use in OpenCode (e.g., file read), verify cc-top shows the tool_result event with correct tool name and duration.

**Acceptance Scenarios**:

1. **Given** a tool executes successfully, **When** `tool.execute.after` fires, **Then** an `opencode.tool_result` event is emitted with attributes: `tool_name`, `success=true`, `duration_ms`. If a `permission.ask` was previously recorded for this `callID`, the event also includes `decision` (mapped from the permission reply) and `source=user`.
2. **Given** a tool execution fails, **When** `tool.execute.error` fires, **Then** an `opencode.tool_result` event is emitted with `success=false`, `error` (message), and `duration_ms`.
3. **Given** `OTEL_LOG_TOOL_DETAILS=1`, **Then** `opencode.tool_result` events include `tool_parameters` (JSON-serialized args, truncated to 4096 characters with `...[truncated]` suffix if `JSON.stringify(args).length` exceeds 4096). The limit is in characters (`string.length`), not bytes.
4. **Given** `OTEL_LOG_TOOL_DETAILS` is unset or `0`, **Then** `tool_parameters` is omitted from `opencode.tool_result` events.
5. **Given** `tool.execute.before` fires, **Then** the plugin records the start timestamp keyed by `callID` for duration calculation, without modifying the `output.args`.
6. **Given** a start-timestamp entry for a `callID` has not received a corresponding `tool.execute.after` or `tool.execute.error` within 10 minutes (600,000ms), **Then** the entry is evicted from the pending map. The plugin sweeps for stale entries on each `tool.execute.after` or `tool.execute.error` callback.
7. **Given** no `permission.ask` was recorded for a tool's `callID` (tool was auto-allowed), **Then** `decision` and `source` attributes are omitted from the `opencode.tool_result` event.
8. **Given** `tool.execute.after` or `tool.execute.error` fires for a `callID` with no entry in the pending start-timestamp map (e.g., plugin initialized mid-session and missed the `tool.execute.before`, or the entry was evicted by orphan cleanup), **Then** the plugin still emits an `opencode.tool_result` event but with `duration_ms` omitted (not set to 0, since 0 implies instant execution). All other attributes (`tool_name`, `success`, `error`, `decision`, `source`) are populated normally.

---

### User Story 5 — User Prompt Event Emission (Priority: P1)

An observer sees user prompt events in cc-top's event stream, enabling conversation flow tracking and stale session detection. Prompt text is privacy-controlled. Events include a `prompt.id` for correlating downstream events to the originating prompt.

**Why this priority**: Enables the stale session alert rule and provides conversation context in the event stream.

**Independent Test**: Send a prompt in OpenCode, verify cc-top shows the user_prompt event with correct `prompt_length`.

**Acceptance Scenarios**:

1. **Given** a user submits a prompt, **When** `chat.message` fires, **Then** an `opencode.user_prompt` event is emitted with a `prompt_length` attribute reflecting the sum of character lengths of all `TextPart` elements in `output.parts`. `FilePart`, `ImagePart`, and other non-text part types are excluded from the count. If `output.parts` is empty or contains no text parts, `prompt_length` is 0.
2. **Given** `OTEL_LOG_USER_PROMPTS=1`, **Then** the `opencode.user_prompt` event includes a `prompt` attribute containing the concatenation of all `TextPart` texts (joined with no separator). Non-text parts are excluded from the prompt text. If the concatenated text exceeds 65,536 characters, it is truncated to 65,536 characters with `...[truncated]` appended.
3. **Given** `OTEL_LOG_USER_PROMPTS` is unset or `0`, **Then** the `opencode.user_prompt` event does not include the `prompt` attribute.
6. **Given** `OTEL_LOG_USER_PROMPTS=1` and `chat.message` fires with `output.parts: [{ type: "text", text: "Fix this: " }, { type: "file", path: "/src/app.ts" }, { type: "text", text: "in the login flow" }]`, **Then** the `prompt` attribute contains `"Fix this: in the login flow"` (TextPart texts concatenated with no separator, FilePart excluded).
4. **Given** `chat.message` fires, **Then** the plugin does not modify `output.message` or `output.parts`.
5. **Given** `chat.message` fires with `input.messageID` available, **Then** the plugin stores this as the current `prompt.id` and includes it on the `opencode.user_prompt` event and all subsequent events (api_request, api_error, tool_result, tool_decision) until the next `chat.message` fires.

---

### User Story 6 — Tool Permission Decision Tracking (Priority: P1)

An observer sees tool permission decision events, enabling cc-top's high rejection rate alert and decision pattern analysis.

**Why this priority**: Feeds cc-top's HighRejection alert rule and provides visibility into agent permission patterns.

**Independent Test**: Trigger a permission prompt in OpenCode, approve or deny it, verify cc-top shows the tool_decision event.

**Acceptance Scenarios**:

1. **Given** a tool requires permission and `permission.ask` fires, **Then** the plugin records the permission ID, tool type, callID, and metadata without modifying `output.status`.
2. **Given** `permission.replied` fires with a previously recorded permission ID, **Then** an `opencode.tool_decision` event is emitted with attributes: `tool_name` (from the recorded permission type), `decision` (mapped: "allow" -> "accept", "deny" -> "reject", any other value -> "unknown"), `source` ("user"), `session_id`.
3. **Given** `permission.replied` fires for a permission ID the plugin has not seen (e.g., handled by another plugin), **Then** no event is emitted and no error occurs.
4. **Given** `permission.replied` fires with an unexpected `response` value (not "allow" or "deny"), **Then** the event is still emitted with `decision=unknown`. The event is not silently dropped.

---

### User Story 7 — Lines of Code Metrics (Priority: P1)

An observer sees LOC additions and deletions for an OpenCode session in cc-top's dashboard stats. Data comes directly from OpenCode's `session.diff` event which provides structured FileDiff data with addition/deletion counts.

**Why this priority**: Directly available from a structured hook (no heuristic parsing), provides a useful productivity metric.

**Independent Test**: Edit a file in OpenCode, verify cc-top shows updated LOC added/removed counts.

**Acceptance Scenarios**:

1. **Given** a file is edited during the session, **When** `session.diff` fires, **Then** `opencode.lines_of_code.count` metrics are emitted: one data point with `type=added` carrying the total additions, one with `type=removed` carrying the total deletions.
2. **Given** the diff includes multiple files, **Then** additions and deletions are summed across all `FileDiff` entries in the array.
3. **Given** a diff has zero additions or zero deletions, **Then** the metric for that type is still emitted with value 0.
4. **Given** `session.diff` fires with an empty diff array (`[]`), **Then** no `opencode.lines_of_code.count` metrics are emitted.
5. **Given** a `FileDiff` entry has `additions` or `deletions` that is `undefined` or `NaN`, **Then** the plugin treats that value as 0.
6. **Given** a session with a prior `session.diff` that produced 15 additions and 3 deletions, **When** a second `session.diff` fires with 10 additions and 5 deletions, **Then** the cumulative `opencode.lines_of_code.count` metric for `type=added` is 25 and for `type=removed` is 8 (running totals across all diffs in the session).

---

### User Story 8 — Active Time Tracking (Priority: P2)

An observer sees active time for an OpenCode session, reflecting periods of actual tool execution and LLM interaction versus idle time. Active time is computed as the union of non-overlapping activity intervals, preventing double-counting when tools and LLM responses overlap.

**Why this priority**: Lower value than direct metrics. Complex to compute accurately. Useful for session duration context.

**Independent Test**: Use OpenCode for several minutes with pauses, verify cc-top shows active time less than wall-clock time.

**Algorithm**: Active time MUST be computed as the sum of non-overlapping intervals of activity:
- An activity interval **starts** when `tool.execute.before` fires (recording `Date.now()`) or when `message.updated` fires with a `time.created` timestamp (converted to ms).
- An activity interval **ends** when the corresponding `tool.execute.after`/`tool.execute.error` fires (recording `Date.now()`) or when `message.updated` fires with `time.completed` set.
- Overlapping intervals MUST be **merged** (union, not sum). For example, if a tool runs from T=1000 to T=3000 and an LLM response runs from T=2000 to T=4000, the merged interval is T=1000 to T=4000 (3 seconds), not 2+2=4 seconds.
- The plugin maintains a sorted list of active intervals and merges overlapping ones on each update.
- After merging, fully-past intervals (where both start and end are before the earliest currently-open interval) SHOULD be collapsed into a single cumulative seconds value. Only the most recent open interval(s) are kept in the list. This prevents unbounded list growth in long sessions.
- Active time MUST be emitted as a cumulative counter on each metric export interval.

**Acceptance Scenarios**:

1. **Given** an active session, **When** tool executions or LLM responses occur, **Then** the plugin accumulates active time as the sum of non-overlapping (merged) intervals of tool execution and LLM response durations.
2. **Given** `opencode.active_time.total` is emitted, **Then** it reflects cumulative seconds of merged activity intervals, not wall-clock time and not the raw sum of individual durations.
3. **Given** the session goes idle (`session.idle` fires with no pending operations), **Then** active time stops accumulating until the next user prompt or tool execution.
4. **Given** a tool executes from T=1000 to T=3000 and an LLM response runs from T=2000 to T=4000, **Then** the active time for these two activities is 3.0 seconds (merged interval T=1000 to T=4000), not 4.0 seconds (sum of individual durations).
5. **Given** two non-overlapping activities — a tool from T=1000 to T=2000 and an LLM response from T=5000 to T=7000 — **Then** the active time is 3.0 seconds (1.0 + 2.0, no overlap to merge).

---

### User Story 9 — Code Edit Decision Metrics (Priority: P2)

An observer sees code edit tool acceptance rates in cc-top, broken down by tool type (edit/write) and language where detectable.

**Why this priority**: Useful for cc-top's tool acceptance dashboard but lower priority than core metrics and events.

**Independent Test**: Approve an edit in OpenCode, verify cc-top shows the decision metric with correct tool type.

**Acceptance Scenarios**:

1. **Given** a permission decision is made for an edit or write tool, **Then** a `opencode.code_edit_tool.decision` metric is emitted with attributes: `tool` (the tool name), `decision` (accept/reject).
2. **Given** the permission's `pattern` field contains a file path (when `pattern` is a string), or `metadata.path` is available, **Then** a `language` attribute is included, derived from the file extension (everything after the last `.` in the filename, e.g., `.tsx` → `tsx`). When `permission.pattern` is an array, extract the language from the first element that contains a file extension. If no element has a file extension, fall back to `permission.metadata.path`. If neither source yields a file extension, or the file has no extension (e.g., `Makefile`), `language` is omitted.
3. **Given** a permission decision is made for a non-editing tool (any `permission.type` other than `"write"` or `"edit"`, case-sensitive), **Then** no `opencode.code_edit_tool.decision` metric is emitted.
4. **Given** `permission.type` is `"write"` or `"edit"` (case-sensitive), **Then** the `opencode.code_edit_tool.decision` metric is emitted. All other `permission.type` values (e.g., `"bash"`, `"read_file"`, `"glob"`, custom tool types) are excluded.

---

### User Story 10 — Configuration & Privacy Controls (Priority: P1)

A developer configures the plugin's OTLP endpoint, export intervals, protocol, and privacy settings. Configuration follows standard OTEL environment variable conventions, with optional overrides via opencode.json plugin config. This allows the plugin to integrate with any OTEL-compatible backend and control sensitive data exposure.

**Why this priority**: Without configuration support, the plugin only works with hardcoded defaults. Env vars are essential for standard OTEL toolchain integration.

**Independent Test**: Set `OTEL_EXPORTER_OTLP_ENDPOINT` to a custom port, verify the plugin sends telemetry there.

**Acceptance Scenarios**:

1. **Given** `OTEL_EXPORTER_OTLP_ENDPOINT` is set, **When** the plugin initializes, **Then** it exports telemetry to that endpoint.
2. **Given** plugin config in opencode.json specifies `endpoint`, **Then** the plugin config value overrides the env var.
3. **Given** `OTEL_EXPORTER_OTLP_PROTOCOL` is set to `http/protobuf`, **Then** the plugin uses HTTP transport instead of gRPC.
4. **Given** `OTEL_METRIC_EXPORT_INTERVAL` is set to `10000`, **Then** metrics are batched and exported every 10 seconds.
5. **Given** `OTEL_LOGS_EXPORT_INTERVAL` is set to `3000`, **Then** log events are batched and exported every 3 seconds.
6. **Given** `OTEL_LOG_USER_PROMPTS=1`, **Then** user prompt events include the full prompt text.
7. **Given** `OTEL_LOG_TOOL_DETAILS=1`, **Then** tool result events include tool parameter JSON (truncated to 4096 characters). **Note**: In the OpenCode plugin, `OTEL_LOG_TOOL_DETAILS` enables full tool argument serialization, which may include file paths, shell commands, or file contents. This is broader in scope than Claude Code's usage of the same variable, which controls MCP metadata inclusion. Operators should be aware of this difference.
8. **Given** neither privacy env var is set, **Then** prompt text and tool details are excluded from events.

---

### User Story 11 — Session Error Event Emission (Priority: P2)

An observer sees session-level error events in cc-top when OpenCode encounters session-level errors (distinct from API errors on individual LLM calls). This provides visibility into session health beyond per-request errors.

**Why this priority**: Complements existing error visibility. Lower priority than per-request api_error events which cover the most common error scenarios.

**Independent Test**: Trigger a session-level error in OpenCode, verify cc-top shows the `opencode.session_error` event with error details.

**Acceptance Scenarios**:

1. **Given** an active session, **When** `session.error` fires with error data, **Then** an `opencode.session_error` event is emitted with attributes: `error` (the error message text) and `error_type` (the error type/class, when available).
2. **Given** `session.error` fires before `session.created` has fired, **Then** no event is emitted (consistent with FR-034).
3. **Given** `session.error` fires with minimal data (only a message string, no type), **Then** the event is still emitted with `error` set and `error_type` omitted.

---

## Behavioral Contract

**Primary flows:**
- When the plugin loads in OpenCode, the system initializes the OTEL SDK with a 5-second timeout, configures cumulative temporality, and registers hooks. No telemetry is emitted until `session.created` fires. Each hook callback is wrapped in a try/catch to prevent disrupting OpenCode.
- When `session.created` fires, the system captures `Session.id`, emits a session count metric (value 1), and begins accepting telemetry from other hooks.
- When `session.created` fires a second time (restart or new session), the system resets all cumulative counters to 0, clears all pending state maps and the last-processed message ID, and starts fresh with the new `Session.id`.
- When the plugin completes initialization and session.created has fired, the system emits an `opencode.plugin.initialized` event with exporter type, plugin version, and endpoint.
- When the LLM completes a response, the system emits cumulative token usage metrics (per type), cumulative cost metric, and an api_request event.
- When the LLM completes a response with both an error AND valid tokens/cost, the system emits both the api_error event and the token/cost metrics.
- When a session-level error occurs (`session.error`), the system emits a session_error event with error details.
- When a tool executes, the system emits a tool_result event with name, duration, success/failure, and permission decision correlation when available.
- When the user submits a prompt, the system emits a user_prompt event with prompt length (TextPart characters only) and stores the prompt.id for downstream event correlation.
- When a permission decision is made, the system emits a tool_decision event (with source=user) and (for edit/write tools) a code_edit_tool.decision metric.
- When files are changed, the system emits lines_of_code.count metrics from session.diff data.
- When OpenCode shuts down, the system flushes buffered telemetry via forceFlush().
- All metric "emissions" described in this spec refer to updating internal counter state. Actual OTLP export occurs on the configured export interval (default: 5 seconds for metrics, 2 seconds for logs/events).

**Error flows:**
- When the OTLP endpoint is unreachable, the system silently drops undeliverable telemetry without affecting OpenCode operation.
- When the gRPC exporter module fails to import (Bun incompatibility), the system immediately falls back to HTTP/protobuf without waiting for a timeout — even if `OTEL_EXPORTER_OTLP_PROTOCOL` is explicitly set to `grpc`.
- When gRPC initialization hangs beyond 5 seconds, the system aborts gRPC and falls back to HTTP/protobuf. Telemetry from hooks that fire during the fallback transition is silently dropped.
- When gRPC initialization succeeds but subsequent exports fail, the system stays on gRPC and relies on the OTEL SDK's retry/backoff mechanism.
- When the LLM returns an error, the system emits an api_error event with error details, status_code (when extractable), and attempt=0 (unknown attempt number).
- When a tool execution fails, the system emits a tool_result event with success=false and error message.
- When a hook callback encounters an unexpected runtime error (e.g., TypeError from unexpected data shape), the system catches it, logs a warning, and returns normally without throwing to OpenCode.
- When a hook fires with unexpected or missing data, the system skips that emission without crashing.
- When `OTEL_EXPORTER_OTLP_ENDPOINT` is set to a malformed value, the system ignores it, falls back to the default endpoint, and logs a warning.
- When `AssistantMessage.cost` is negative, the system skips the cost metric and logs a warning.
- When `permission.replied` contains an unexpected response value, the system emits the event with decision=unknown rather than dropping it.

**Boundary conditions:**
- When a message.updated event fires for an incomplete/streaming message (time.completed not set), the system does not emit metrics until completion.
- When message.updated fires for an already-processed message ID (matching the last processed ID), the system skips duplicate emission.
- When permission.replied fires for an unknown permission ID, the system silently ignores it.
- When a session.diff contains zero additions and zero deletions, the system emits metrics with value 0 (as cumulative totals).
- When a session.diff contains an empty array, the system emits no LOC metrics.
- When multiple session.diff events fire in a session, the system maintains cumulative running totals. Each diff's additions/deletions are added to the session total.
- When no configuration is provided, the system uses sensible defaults (gRPC with HTTP fallback, localhost:4317, cumulative temporality).
- When no `session.created` event has fired, the system buffers no telemetry and emits nothing. All hooks that fire before `session.created` are silently ignored — no state (counters, pending maps, timestamps) is accumulated.
- When an orphaned start-timestamp entry is older than 10 minutes, it is evicted on the next tool completion callback.
- When `tool.execute.after` or `tool.execute.error` fires for a callID with no pending start timestamp, the system emits the tool_result event with `duration_ms` omitted.
- When computing active time, overlapping activity intervals (concurrent tool+LLM) are merged (union), not summed.

---

## Edge Cases

- What happens when OpenCode is restarted mid-session? Expected: A new `session.created` event fires with a new `Session.id`. The plugin resets all cumulative counters to 0, clears all pending state maps (start timestamps, permission records, last-processed message ID), and starts fresh with the new `Session.id`. The old session in cc-top remains with its last-known data; a new session appears.
- What happens when two OpenCode instances run simultaneously with the plugin? Expected: Each receives its own `session.created` event with a distinct `Session.id`. Both emit to the same OTLP endpoint. cc-top sees two distinct sessions.
- What happens when the OTLP endpoint becomes unreachable mid-session? Expected: Plugin continues tracking internally. Telemetry is dropped silently. When the endpoint recovers, new emissions resume (no backfill of dropped data).
- What happens when message.updated fires multiple times for the same message during streaming? Expected: Plugin checks for `time.completed` being set before emitting. Duplicate emissions are prevented by tracking the last processed message ID. If the message ID matches the last processed ID, the plugin skips emission.
- What happens when a tool.execute.before fires but no corresponding after/error fires? Expected: The start timestamp entry is orphaned. The plugin evicts orphaned entries older than 10 minutes (600,000ms) by sweeping the pending map on each `tool.execute.after` or `tool.execute.error` callback. No tool_result event is emitted for the orphaned entry.
- What happens when tool.execute.after or tool.execute.error fires for a callID with no entry in the pending start-timestamp map? Expected: The plugin still emits an `opencode.tool_result` event but with `duration_ms` omitted (not set to 0, since 0 implies instant execution). This can happen if the plugin initialized mid-session and missed prior `before` events, or if the entry was evicted by orphan cleanup for a long-running tool.
- What happens when a callID is reused after an orphaned entry is evicted? Expected: The plugin records a fresh start timestamp for the new use. The evicted entry does not interfere. Duration is computed from the new before/after pair.
- What happens when permission.ask fires but permission.replied never fires (user closes OpenCode)? Expected: The pending permission record is orphaned. No tool_decision event is emitted. The plugin's shutdown flush does not depend on permission records.
- What happens when the plugin receives a message with zero tokens (e.g., empty response)? Expected: Metrics are emitted with value 0. This is valid data.
- What happens when session.diff fires with an empty diff array? Expected: No lines_of_code.count metrics are emitted (nothing changed).
- What happens when a FileDiff entry has undefined or NaN additions/deletions? Expected: The plugin treats undefined/NaN values as 0.
- What happens when the gRPC exporter module fails to import? Expected: The plugin immediately falls back to HTTP/protobuf on port 4318 without waiting for any timeout. This is the expected path on Bun where native gRPC bindings are incompatible.
- What happens when gRPC initialization hangs (module loads but SDK init does not complete)? Expected: The 5-second initialization timeout fires, the plugin aborts gRPC and falls back to HTTP/protobuf. Telemetry from hooks that fire during the fallback transition is silently dropped. OpenCode startup is not blocked.
- What happens after gRPC initialization succeeds but the first export fails? Expected: The plugin stays on gRPC. The OTEL SDK's built-in retry/backoff handles transient connection failures. No protocol fallback occurs after successful initialization.
- What happens when tool_parameters JSON exceeds 4096 characters with OTEL_LOG_TOOL_DETAILS=1? Expected: The JSON string is truncated to 4096 characters (`string.length`) and `...[truncated]` is appended.
- What happens when AssistantMessage.cost is negative? Expected: The plugin skips the cost metric emission for that response, logs a warning internally, and does not modify the cumulative cost total.
- What happens when an AssistantMessage has both an error AND valid tokens/cost? Expected: The plugin emits both the api_error event and the token/cost metrics. Tokens were consumed regardless of the error.
- What happens when a user prompt contains both TextParts and FileParts? Expected: `prompt_length` counts only TextPart characters. FileParts and other non-text parts are excluded from the count.
- What happens when a tool and an LLM response overlap in time for active time tracking? Expected: The overlapping intervals are merged (union). A tool from T=1000-3000 and LLM from T=2000-4000 produces 3 seconds of active time, not 4.
- What happens when the active time interval list grows very large in a long session? Expected: After merging, fully-past intervals (where both start and end are before the earliest currently-open interval) are collapsed into a single cumulative seconds value. Only the most recent open interval(s) are kept in the list.
- What happens when a hook callback throws a TypeError due to an unexpected data shape? Expected: The try/catch wrapping the callback catches the error, logs a warning via the plugin's internal logger, and returns normally. OpenCode is not disrupted.
- What happens when the plugin cannot read its package.json? Expected: `service.version` and `app.version` are set to `"unknown"`.
- What happens when `OTEL_EXPORTER_OTLP_ENDPOINT` is set to a malformed value (e.g., `"not-a-url"`, empty string)? Expected: The plugin ignores the malformed value, falls back to the default endpoint, and logs a warning.
- What happens when `OTEL_EXPORTER_OTLP_PROTOCOL=grpc` but the gRPC module fails to import? Expected: The plugin still falls back to HTTP/protobuf. Explicit protocol configuration does not prevent fallback — having some telemetry is better than none.
- What happens when `session.diff` fires before `session.created`? Expected: The diff data is silently ignored. No metrics are emitted and no state is accumulated.
- What happens when multiple `session.diff` events fire during a session? Expected: Each diff's additions/deletions are added to the cumulative running total. The emitted metric reflects the session total, not the individual diff delta.
- What happens when `OTEL_LOG_USER_PROMPTS=1` and the concatenated prompt text exceeds 65,536 characters? Expected: The prompt text is truncated to 65,536 characters and `...[truncated]` is appended.
- What happens when `session.error` fires? Expected: The plugin emits an `opencode.session_error` event with `error` and `error_type` (when available). If `session.created` has not yet fired, the event is not emitted.
- What happens in a long session with thousands of messages? Expected: The plugin tracks only the last processed message ID. Since `message.updated` fires sequentially for the same message, tracking just the last ID is sufficient to prevent duplicates. If a very old message ID fires again after a different message has been processed in between, it would be emitted — this is acceptable since it represents a genuinely new `message.updated` callback for that ID.

---

## Explicit Non-Behaviors

- The system must not modify tool arguments via `tool.execute.before` because it is a passive observer and must not alter agent behavior.
- The system must not set `output.status` in `permission.ask` because it must not influence permission decisions.
- The system must not modify `output.message` or `output.parts` in `chat.message` because it must not alter user prompts.
- The system must not modify `output` fields in `tool.execute.after` because it must not alter tool results.
- The system must not inject environment variables via `shell.env` because it must not influence the agent's execution environment.
- The system must not modify system prompts via `experimental.chat.system.transform`.
- The system must not modify LLM parameters via `chat.params`.
- The system must not block OpenCode startup if the OTLP endpoint is unreachable or the SDK initialization hangs.
- The system must not persist telemetry to disk (it is an exporter, not a collector).
- The system must not attempt to parse bash tool output for git commit or PR detection because this requires fragile heuristic string matching.
- The system must not set `OTEL_EXPORTER_OTLP_METRICS_TEMPORALITY_PREFERENCE` — the OTLP SDK default (cumulative for Sum instruments) is the correct configuration.

---

## Integration Boundaries

### OpenCode Plugin System

- **Data in**: Hook callbacks with event/message/tool/permission data (see docs/06-hook-payload-reference.md)
- **Data out**: Nothing — the plugin never modifies hook output parameters
- **Contract**: TypeScript `Plugin` type from `@opencode-ai/plugin`. Event hooks via `event` callback; direct hooks via named functions. The `session.created` event provides the `Session.id` used for all telemetry.
- **On failure**: If a hook callback throws, OpenCode may log the error. The plugin must catch all errors internally to avoid disrupting OpenCode.
- **Shutdown**: If OpenCode provides a plugin shutdown hook or process exit signal, the plugin calls `forceFlush()` on meter and logger providers. If no hook exists, up to 5 seconds of metrics and 2 seconds of events may be lost on exit (known limitation).
- **Development**: Real OpenCode instance for integration/E2E tests. Mock plugin context for unit tests.

### OTLP Receiver (cc-top or any OTLP-compatible collector)

- **Data in**: Nothing (plugin is the sender)
- **Data out**: OTLP metrics (cumulative Sum counters) and OTLP Log Records (events), via gRPC (port 4317) or HTTP (port 4318)
- **Contract**: OTLP protobuf format. Metrics as cumulative Sum data points (default OTLP temporality). Events as Log Records with event name and key-value attributes. cc-top computes deltas from cumulative counters using its `PreviousValues` map.
- **On failure**: Silent drop. OTEL SDK's built-in retry/backoff handles transient failures. Persistent failure results in dropped telemetry with no impact on OpenCode.
- **Development**: Mock OTLP server (e.g., in-memory gRPC/HTTP server) for integration tests. Real cc-top for E2E validation.

### Anthropic API (indirect, via OpenCode)

- **Data in**: The plugin reads LLM response metadata from `AssistantMessage` (tokens, cost, model, timing, errors). It does not call the API directly.
- **Data out**: Nothing — the plugin does not interact with the API
- **Contract**: `AssistantMessage` type from OpenCode SDK. Fields: `tokens.{input, output, reasoning, cache.{read, write}}`, `cost`, `modelID`, `providerID`, `time.{created, completed}`, `error`.
- **On failure**: If the API returns an error, the plugin observes `AssistantMessage.error` and emits an `opencode.api_error` event. The plugin itself never fails due to API issues.
- **Development**: Real Anthropic API not needed for plugin tests. Mock `AssistantMessage` objects suffice.

---

## Metric Temporality

The plugin MUST use **cumulative temporality** (the OTLP default for Sum instruments). This means:

1. **Internal state**: The plugin maintains running totals for all counter metrics (`token.usage`, `cost.usage`, `active_time.total`, `lines_of_code.count`, `session.count`, `code_edit_tool.decision`). Each emission reflects the cumulative total since session start.

2. **OTLP configuration**: The plugin MUST NOT set `OTEL_EXPORTER_OTLP_METRICS_TEMPORALITY_PREFERENCE`. The OTLP SDK defaults to cumulative temporality for Sum instruments, which is the correct setting.

3. **cc-top alignment**: cc-top computes deltas from cumulative counters using a `PreviousValues` map keyed by `MetricKey(name, attributes)`. When the plugin emits cumulative values, cc-top subtracts the previous value to get the delta. If a counter resets (new value < previous, e.g., new session), cc-top treats the full new value as the delta. This existing mechanism works correctly with cumulative temporality — no cc-top changes are needed for temporality handling.

4. **Why not delta?**: Claude Code configures `OTEL_EXPORTER_OTLP_METRICS_TEMPORALITY_PREFERENCE=delta`, but this is a Claude Code-specific configuration choice. Using cumulative temporality is the OTLP standard for Sum instruments, aligns with cc-top's `PreviousValues` delta computation, and avoids the risk of double-counting values that are already accumulated.

---

## Metric Export Timing

All metric "emissions" described in BDD scenarios and user stories refer to **updating internal counter state**. Actual OTLP export occurs on the configured export interval:

- **Metrics**: Default 5-second export interval. Internal counters are updated immediately on hook callbacks, but the OTLP exporter batches and sends them on the next periodic flush.
- **Log Records (events)**: Default 2-second export interval. Events are buffered and exported on the next periodic flush.

**Implications for testing**: Integration tests that assert metrics/events arrive at a mock OTLP server MUST account for export interval latency. After triggering a hook callback, the test must wait at least one full export interval before asserting that the telemetry was received. The `forceFlush()` API can be used in tests to trigger immediate export without waiting.

---

## Standard Attributes

cc-top extracts standard attributes from every metric and event. The following table lists each expected attribute with its disposition for the OpenCode plugin:

| Attribute | Disposition | Source | Notes |
|-----------|------------|--------|-------|
| `session.id` | **Included** | `Session.id` from `session.created` event | Primary key for session data. MUST be on all metrics and events. |
| `terminal.type` | **Included** | `TERM_PROGRAM` environment variable | Detected at initialization. The raw `TERM_PROGRAM` value is lowercased and used directly as `terminal.type` (no other normalization). Falls back to `"unknown"` when unset. Example mappings: `iTerm2` → `iterm2`, `vscode` → `vscode`, `iTerm.app` → `iterm.app`, `WarpTerminal` → `warpterminal`. |
| `model` | **Included** | Last seen `AssistantMessage.modelID` | Updated on each completed `message.updated`. Session-level attribute attached to all subsequent emissions. Initially unset until first LLM response. **Note**: The session-level `model` attribute reflects the most recently observed model and may differ from the per-event `model` on `api_request` and `api_error` events (which carry the specific response's model). This is by design — session-level `model` is a convenience attribute for cc-top's `SessionData.Model` field, not a precise per-event correlation. |
| `prompt.id` | **Included (best-effort)** | `chat.message.input.messageID` | Correlates events from a single user prompt. SHOULD be included when `messageID` is available. Updated on each `chat.message` callback. |
| `app.version` | **Included** | Plugin's `package.json` version | Same value as `service.version` resource attribute. This duplication is intentional for cc-top compatibility — `service.version` is a resource attribute while `app.version` is a per-datapoint attribute. Claude Code does this because `app.version` is configurable via `OTEL_METRICS_INCLUDE_VERSION`. The OpenCode plugin includes both unconditionally as an alignment choice. |
| `organization.id` | **Omitted** | Not applicable | Anthropic-specific. OpenCode has no organization concept. cc-top will show blank for this field on OpenCode sessions. |
| `user.account_uuid` | **Omitted** | Not applicable | Anthropic-specific. OpenCode has no account UUID concept. |
| `user.id` | **Omitted** | Not applicable | Claude Code uses an anonymous device/installation ID. OpenCode has no equivalent. |
| `speed` | **Omitted** | Not applicable | Claude Code fast-mode indicator ("fast"/"normal"). OpenCode has no fast/normal mode concept. cc-top features keyed on `speed` will not apply to OpenCode sessions. |

---

## BDD Scenarios

### Feature: Plugin Initialization

#### Background

- **Given** the OpenCode OTEL plugin is installed in `.opencode/plugins/`

#### Scenario: Plugin initializes and emits session count on session.created

**Traces to**: User Story 1, Acceptance Scenarios 1 and 5
**Category**: Happy Path

- **Given** cc-top is running and listening on `localhost:4317`
- **When** OpenCode starts and the `session.created` event fires with `Session.id: "oc-sess-abc"`
- **Then** the plugin captures `Session.id` as the session identifier
- **And** emits a `opencode.session.count` metric with value 1
- **And** all subsequent telemetry includes `session.id=oc-sess-abc`
- **And** cc-top displays a new session entry with `service.name: opencode`

---

#### Scenario: Plugin starts silently when endpoint is unreachable

**Traces to**: User Story 1, Acceptance Scenario 2
**Category**: Error Path

- **Given** no OTLP receiver is running on the configured endpoint
- **When** OpenCode starts a new session
- **Then** OpenCode starts normally with no visible errors
- **And** the plugin initializes and registers hooks
- **But** no telemetry is delivered (silently dropped by OTEL SDK)

---

#### Scenario: Plugin uses default gRPC configuration

**Traces to**: User Story 1, Acceptance Scenario 3(a)
**Category**: Happy Path

- **Given** no OTEL-related environment variables are set
- **And** no plugin config is specified in opencode.json
- **And** the gRPC OTLP exporter module loads successfully
- **And** gRPC initialization completes within 5 seconds
- **When** the plugin initializes
- **Then** it uses gRPC transport to `localhost:4317`
- **And** metric export interval is 5000ms and log export interval is 2000ms

---

#### Scenario: gRPC import failure triggers immediate HTTP fallback

**Traces to**: User Story 1, Acceptance Scenario 3(b)
**Category**: Error Path

- **Given** the gRPC OTLP exporter module fails to import (e.g., Bun runtime incompatibility with native gRPC bindings)
- **When** the plugin initializes
- **Then** the plugin immediately falls back to the HTTP/protobuf exporter on `localhost:4318`
- **And** no timeout is waited (fallback is immediate on import error)
- **And** OpenCode startup is not blocked

---

#### Scenario: gRPC initialization timeout triggers HTTP fallback

**Traces to**: User Story 1, Acceptance Scenario 3(c)
**Category**: Error Path

- **Given** the gRPC OTLP exporter module loads successfully
- **But** OTEL SDK initialization does not complete within 5 seconds (e.g., hanging connection negotiation)
- **When** the 5-second timeout fires
- **Then** the plugin aborts gRPC initialization and falls back to HTTP/protobuf on `localhost:4318`
- **And** telemetry from hooks that fired during the fallback transition is silently dropped
- **And** OpenCode startup is not blocked

---

#### Scenario: Successful gRPC init uses SDK retry on export failure

**Traces to**: User Story 1, Acceptance Scenario 3(d)
**Category**: Happy Path

- **Given** gRPC initialization completed successfully
- **And** the OTLP endpoint becomes temporarily unreachable
- **When** a metric export fails
- **Then** the plugin stays on gRPC transport
- **And** the OTEL SDK's built-in retry/backoff handles the transient failure
- **And** no protocol fallback to HTTP occurs

---

#### Scenario: Plugin emits required resource attributes

**Traces to**: User Story 1, Acceptance Scenario 4
**Category**: Happy Path

- **Given** the plugin initializes
- **When** any metric or event is emitted
- **Then** the OTLP resource includes `service.name` = "opencode"
- **And** `service.version` is set to the plugin's npm package version (read from package.json)
- **And** `os.type`, `os.version`, and `host.arch` are set from the runtime environment

---

#### Scenario: Standard attributes included on all telemetry

**Traces to**: User Story 1, Acceptance Scenario 7
**Category**: Happy Path

- **Given** the plugin has initialized with `TERM_PROGRAM=iTerm2`
- **And** the last completed LLM response had `modelID: "claude-opus-4-6"`
- **When** any metric or event is emitted
- **Then** it includes `terminal.type=iterm2`
- **And** it includes `model=claude-opus-4-6`
- **And** it includes `app.version` matching the plugin's package.json version

---

#### Scenario: No telemetry emitted before session.created

**Traces to**: User Story 1, Acceptance Scenario 9
**Category**: Edge Case

- **Given** the plugin has initialized and registered hooks
- **But** `session.created` has not yet fired
- **When** any other hook fires (e.g., `chat.message`)
- **Then** the plugin does not emit any telemetry

---

#### Scenario: Plugin never modifies hook outputs

**Traces to**: User Story 1, Acceptance Scenario 6
**Category**: Edge Case

- **Given** the plugin is registered for `tool.execute.before`
- **When** the hook fires with mutable output `{ args: { file: "test.ts" } }`
- **Then** after the plugin's callback returns, `output.args` remains `{ file: "test.ts" }` unchanged

---

#### Scenario: Graceful shutdown flushes telemetry

**Traces to**: User Story 1, Acceptance Scenario 8
**Category**: Happy Path

- **Given** the plugin has an active session with buffered telemetry
- **When** the plugin's shutdown handler is invoked
- **Then** `forceFlush()` is called on the meter provider and logger provider
- **And** buffered metrics and events are exported before the process exits

---

#### Scenario: Hook callback error is caught and logged

**Traces to**: User Story 1, Acceptance Scenario 11
**Category**: Error Path

- **Given** the plugin is initialized with an active session
- **When** a hook callback (e.g., `message.updated`) encounters an unexpected runtime error (e.g., `TypeError` from `AssistantMessage.tokens` being an unexpected shape)
- **Then** the plugin catches the error internally
- **And** logs a warning via the plugin's internal logger
- **And** returns normally without throwing to OpenCode
- **And** subsequent hook callbacks continue to function

---

#### Scenario: Plugin version defaults to unknown when package.json unavailable

**Traces to**: User Story 1, Acceptance Scenario 12
**Category**: Error Path

- **Given** the plugin cannot read its own `package.json` (e.g., import fails, file not found)
- **When** the plugin initializes
- **Then** `service.version` resource attribute is set to `"unknown"`
- **And** `app.version` datapoint attribute is set to `"unknown"`
- **And** initialization continues normally

---

#### Scenario: Malformed endpoint falls back to default

**Traces to**: User Story 1, Acceptance Scenario 13
**Category**: Error Path

- **Given** `OTEL_EXPORTER_OTLP_ENDPOINT` is set to `"not-a-url"`
- **When** the plugin initializes
- **Then** the malformed value is ignored
- **And** the plugin uses the default endpoint (`localhost:4317` for gRPC or `localhost:4318` for HTTP)
- **And** a warning is logged

---

#### Scenario: Explicit gRPC protocol still falls back to HTTP on import failure

**Traces to**: User Story 1, Acceptance Scenario 14
**Category**: Error Path

- **Given** `OTEL_EXPORTER_OTLP_PROTOCOL=grpc`
- **And** the gRPC OTLP exporter module fails to import
- **When** the plugin initializes
- **Then** the plugin falls back to HTTP/protobuf on `localhost:4318`
- **And** telemetry is exported via HTTP despite the explicit gRPC configuration

---

#### Scenario: Plugin emits initialization diagnostic event

**Traces to**: User Story 1, Acceptance Scenario 15
**Category**: Happy Path

- **Given** the plugin completes initialization with gRPC transport
- **And** `session.created` has fired
- **When** the initialization diagnostic is emitted
- **Then** an `opencode.plugin.initialized` event is emitted with attributes:
  - `exporter_type=grpc`
  - `plugin_version` matching the plugin's package.json version
  - `endpoint=localhost:4317`

---

#### Scenario: Pre-session hooks do not accumulate state

**Traces to**: User Story 1, Acceptance Scenario 9
**Category**: Edge Case

- **Given** the plugin has initialized and registered hooks
- **But** `session.created` has not yet fired
- **When** `session.diff` fires with diff data, or `tool.execute.before` fires, or `permission.ask` fires
- **Then** no telemetry is emitted
- **And** no state is accumulated (no counters updated, no start timestamps recorded, no permission records stored)

---

#### Scenario: Session restart resets all state

**Traces to**: User Story 1, Acceptance Scenario 10
**Category**: Edge Case

- **Given** the plugin has an active session with `session.id=sess-old`
- **And** cumulative token count is 5000 and cumulative cost is 2.50
- **And** there are pending entries in the start-timestamp map and permission records
- **When** `session.created` fires again with `Session.id: "sess-new"`
- **Then** `session.id` is updated to `sess-new` on all subsequent telemetry
- **And** all cumulative counters reset to 0
- **And** a new `opencode.session.count` metric is emitted with value 1
- **And** the pending start-timestamp map is cleared
- **And** pending permission records are cleared
- **And** the last-processed message ID is cleared

---

### Feature: Token Usage & Cost Metrics

#### Scenario: Token metrics emitted on LLM response completion

**Traces to**: User Story 2, Acceptance Scenario 1
**Category**: Happy Path

- **Given** an active session with session ID "sess-1"
- **When** `message.updated` fires with a completed `AssistantMessage` containing `tokens: { input: 1000, output: 500, reasoning: 200, cache: { read: 300, write: 50 } }`
- **Then** the plugin emits `opencode.token.usage` metric data points:
  - `type=input`, value=1000
  - `type=output`, value=500
  - `type=cacheRead`, value=300
  - `type=cacheCreation`, value=50
- **And** each data point includes `session.id=sess-1`

---

#### Scenario: Cost metric emitted on LLM response completion

**Traces to**: User Story 2, Acceptance Scenario 2
**Category**: Happy Path

- **Given** an active session
- **When** `message.updated` fires with `AssistantMessage` having `cost: 0.0425` and `modelID: "claude-opus-4-6"`
- **Then** the plugin emits a `opencode.cost.usage` metric with value 0.0425
- **And** the metric includes `model=claude-opus-4-6`

---

#### Scenario: Reasoning tokens emitted as OpenCode extension

**Traces to**: User Story 2, Acceptance Scenario 3
**Category**: Alternate Path

- **Given** a completed `AssistantMessage` with `tokens.reasoning: 200`
- **When** the plugin processes the message
- **Then** an `opencode.token.usage` data point with `type=reasoning` and value 200 is emitted

---

#### Scenario Outline: Cumulative token counters across multiple responses

**Traces to**: User Story 2, Acceptance Scenario 4
**Category**: Happy Path

- **Given** the session has accumulated `<previous_total>` input tokens
- **When** a new response arrives with `<new_input>` input tokens
- **Then** the cumulative `opencode.token.usage` metric for `type=input` is `<expected_total>`

**Examples**:

| previous_total | new_input | expected_total |
|----------------|-----------|----------------|
| 0              | 1000      | 1000           |
| 1000           | 500       | 1500           |
| 1500           | 2000      | 3500           |

---

#### Scenario: Incomplete streaming message does not emit metrics

**Traces to**: User Story 2, Acceptance Scenario 5
**Category**: Edge Case

- **Given** an active session
- **When** `message.updated` fires with an `AssistantMessage` where `time.completed` is undefined and `tokens.input` is 0
- **Then** no token or cost metrics are emitted

---

#### Scenario: Negative cost skips emission

**Traces to**: User Story 2, Acceptance Scenario 6
**Category**: Error Path

- **Given** an active session with cumulative cost of 1.50
- **When** `message.updated` fires with `AssistantMessage` having `cost: -1`
- **Then** no cost metric is emitted for this response
- **And** the cumulative cost total remains 1.50
- **And** the plugin logs a warning internally

---

#### Scenario: Error response with valid tokens emits both events

**Traces to**: User Story 2, Acceptance Scenario 7
**Category**: Alternate Path

- **Given** an active session
- **When** `message.updated` fires with an `AssistantMessage` having `error: { type: "api", message: "rate_limit", status: 429 }` AND `tokens: { input: 500, output: 100, reasoning: 0, cache: { read: 200, write: 0 } }` AND `cost: 0.02` AND `time.completed` set
- **Then** the plugin emits an `opencode.api_error` event with the error details
- **And** the plugin also emits `opencode.token.usage` metrics for input=500, output=100, cacheRead=200, cacheCreation=0
- **And** the plugin also emits an `opencode.cost.usage` metric with value 0.02
- **And** the cumulative token and cost totals are updated

---

#### Scenario: Duplicate message ID skipped

**Traces to**: User Story 2, Acceptance Scenario 5
**Category**: Edge Case

- **Given** an active session
- **And** `message.updated` has already been processed for `AssistantMessage.id: "msg-99"` with `time.completed` set
- **When** `message.updated` fires again for the same `AssistantMessage.id: "msg-99"` with `time.completed` set
- **Then** no metrics or events are emitted (duplicate detected — matches last processed message ID)

---

### Feature: API Request & Error Events

#### Scenario: API request event emitted on response completion

**Traces to**: User Story 3, Acceptance Scenario 1
**Category**: Happy Path

- **Given** an active session
- **When** `message.updated` fires with a completed `AssistantMessage` having `modelID: "claude-opus-4-6"`, `cost: 0.05`, `tokens: { input: 2000, output: 800, cache: { read: 500, write: 100 } }`, `time: { created: 1000, completed: 3500 }`
- **Then** an `opencode.api_request` event is emitted with attributes:
  - `model=claude-opus-4-6`
  - `cost_usd=0.05`
  - `duration_ms=2500`
  - `input_tokens=2000`
  - `output_tokens=800`
  - `cache_read_tokens=500`
  - `cache_creation_tokens=100`

---

#### Scenario: API error event emitted on LLM failure with extended attributes

**Traces to**: User Story 3, Acceptance Scenario 2
**Category**: Error Path

- **Given** an active session
- **When** `message.updated` fires with an `AssistantMessage` having `error: { type: "api", message: "rate_limit_exceeded", status: 429 }` and `modelID: "claude-opus-4-6"`
- **Then** an `opencode.api_error` event is emitted with attributes:
  - `model=claude-opus-4-6`
  - `error=rate_limit_exceeded`
  - `duration_ms` computed from message timing
  - `status_code=429`
  - `attempt=0` (unknown attempt number)

---

#### Scenario: API error without extractable status code

**Traces to**: User Story 3, Acceptance Scenario 2
**Category**: Alternate Path

- **Given** an active session
- **When** `message.updated` fires with an `AssistantMessage` having `error: { type: "unknown", message: "Connection reset" }`
- **Then** an `opencode.api_error` event is emitted with `error=Connection reset`
- **And** `status_code` is omitted (not available on this error type)
- **And** `attempt=0` (unknown attempt number)

---

#### Scenario: Provider ID included as extended attribute

**Traces to**: User Story 3, Acceptance Scenario 3
**Category**: Alternate Path

- **Given** a completed `AssistantMessage` with `providerID: "anthropic"`
- **When** the api_request event is emitted
- **Then** it includes `provider=anthropic`

---

### Feature: Tool Execution Events

#### Scenario: Successful tool execution emits tool_result event

**Traces to**: User Story 4, Acceptance Scenario 1
**Category**: Happy Path

- **Given** `tool.execute.before` fired for `callID: "call-1"` with `tool: "read"` at time T=0
- **And** no `permission.ask` was recorded for `callID: "call-1"`
- **When** `tool.execute.after` fires for `callID: "call-1"` at time T=150ms
- **Then** an `opencode.tool_result` event is emitted with:
  - `tool_name=read`
  - `success=true`
  - `duration_ms=150`
- **And** `decision` and `source` attributes are omitted (no permission correlation)

---

#### Scenario: Tool result includes decision from permission correlation

**Traces to**: User Story 4, Acceptance Scenarios 1 and 7
**Category**: Alternate Path

- **Given** `permission.ask` fired with `{ id: "perm-1", type: "write", callID: "call-5" }`
- **And** `permission.replied` fired with `{ permissionID: "perm-1", response: "allow" }`
- **And** `tool.execute.before` fired for `callID: "call-5"` at time T=0
- **When** `tool.execute.after` fires for `callID: "call-5"` at time T=200ms
- **Then** an `opencode.tool_result` event is emitted with:
  - `tool_name=write`
  - `success=true`
  - `duration_ms=200`
  - `decision=accept`
  - `source=user`

---

#### Scenario: Failed tool execution emits tool_result with error

**Traces to**: User Story 4, Acceptance Scenario 2
**Category**: Error Path

- **Given** `tool.execute.before` fired for `callID: "call-2"` with `tool: "bash"` at time T=0
- **When** `tool.execute.error` fires for `callID: "call-2"` at time T=5000ms with `error.message: "Command timed out"`
- **Then** an `opencode.tool_result` event is emitted with:
  - `tool_name=bash`
  - `success=false`
  - `error=Command timed out`
  - `duration_ms=5000`

---

#### Scenario: Tool details included when OTEL_LOG_TOOL_DETAILS enabled

**Traces to**: User Story 4, Acceptance Scenario 3
**Category**: Alternate Path

- **Given** `OTEL_LOG_TOOL_DETAILS=1`
- **And** a tool executes with args `{ file_path: "/src/main.ts", content: "..." }`
- **When** the `opencode.tool_result` event is emitted
- **Then** it includes `tool_parameters` with the JSON-serialized args

---

#### Scenario: Tool parameters truncated when exceeding size limit

**Traces to**: User Story 4, Acceptance Scenario 3
**Category**: Edge Case

- **Given** `OTEL_LOG_TOOL_DETAILS=1`
- **And** a tool executes with args whose `JSON.stringify(args).length` exceeds 4096 characters
- **When** the `opencode.tool_result` event is emitted
- **Then** `tool_parameters` contains the first 4096 characters of the JSON string followed by `...[truncated]`

---

#### Scenario: Tool details omitted by default

**Traces to**: User Story 4, Acceptance Scenario 4
**Category**: Happy Path

- **Given** `OTEL_LOG_TOOL_DETAILS` is not set
- **When** an `opencode.tool_result` event is emitted
- **Then** it does not include a `tool_parameters` attribute

---

#### Scenario: Plugin records start time without modifying args

**Traces to**: User Story 4, Acceptance Scenario 5
**Category**: Edge Case

- **Given** `tool.execute.before` fires with `output: { args: { command: "ls" } }`
- **When** the plugin's callback returns
- **Then** `output.args` still equals `{ command: "ls" }`
- **And** the plugin has internally recorded a start timestamp for the callID

---

#### Scenario: Orphaned tool start timestamp is cleaned up

**Traces to**: User Story 4, Acceptance Scenario 6
**Category**: Edge Case

- **Given** `tool.execute.before` fired for `callID: "stale-1"` at T=0
- **And** 11 minutes have elapsed with no corresponding `tool.execute.after` or `tool.execute.error` for "stale-1"
- **When** `tool.execute.after` fires for a different `callID` at T=660000
- **Then** the entry for "stale-1" is no longer in the pending start-timestamp map
- **And** no `opencode.tool_result` event was emitted for "stale-1"

---

#### Scenario: Tool completion without prior start emits event without duration

**Traces to**: User Story 4, Acceptance Scenario 8
**Category**: Edge Case

- **Given** no `tool.execute.before` was recorded for `callID: "late-1"` (e.g., plugin initialized mid-session)
- **When** `tool.execute.after` fires for `callID: "late-1"` with `tool: "read"`
- **Then** an `opencode.tool_result` event is emitted with:
  - `tool_name=read`
  - `success=true`
- **And** `duration_ms` is omitted (not set to 0)
- **And** all other attributes are populated normally

---

### Feature: User Prompt Events

#### Scenario: User prompt event with length only

**Traces to**: User Story 5, Acceptance Scenario 1
**Category**: Happy Path

- **Given** `OTEL_LOG_USER_PROMPTS` is not set
- **When** the user submits a prompt via `chat.message` with `output.parts: [{ type: "text", text: "Fix the login bug" }]` (18 characters)
- **Then** an `opencode.user_prompt` event is emitted with `prompt_length=18`
- **But** no `prompt` attribute is included

---

#### Scenario: User prompt event with full text when enabled

**Traces to**: User Story 5, Acceptance Scenario 2
**Category**: Alternate Path

- **Given** `OTEL_LOG_USER_PROMPTS=1`
- **When** the user submits a prompt via `chat.message` with `output.parts: [{ type: "text", text: "Fix the login bug" }]`
- **Then** an `opencode.user_prompt` event is emitted with `prompt_length=18` and `prompt=Fix the login bug`

---

#### Scenario: Multi-part prompt counts only TextPart characters

**Traces to**: User Story 5, Acceptance Scenario 1
**Category**: Edge Case

- **Given** `OTEL_LOG_USER_PROMPTS` is not set
- **When** `chat.message` fires with `output.parts: [{ type: "text", text: "Fix this: " }, { type: "file", path: "/src/app.ts" }, { type: "text", text: "in the login flow" }]`
- **Then** an `opencode.user_prompt` event is emitted with `prompt_length=27` (10 + 17, FilePart excluded)
- **But** no `prompt` attribute is included

---

#### Scenario: Multi-part prompt with full text when privacy enabled

**Traces to**: User Story 5, Acceptance Scenario 6
**Category**: Alternate Path

- **Given** `OTEL_LOG_USER_PROMPTS=1`
- **When** `chat.message` fires with `output.parts: [{ type: "text", text: "Fix this: " }, { type: "file", path: "/src/app.ts" }, { type: "text", text: "in the login flow" }]`
- **Then** an `opencode.user_prompt` event is emitted with `prompt_length=27`
- **And** `prompt=Fix this: in the login flow` (TextPart texts concatenated with no separator, FilePart excluded)

---

#### Scenario: Very long prompt text is truncated when privacy enabled

**Traces to**: User Story 5, Acceptance Scenario 2
**Category**: Edge Case

- **Given** `OTEL_LOG_USER_PROMPTS=1`
- **When** `chat.message` fires with a prompt text exceeding 65,536 characters
- **Then** the `prompt` attribute is truncated to 65,536 characters with `...[truncated]` appended
- **And** `prompt_length` reflects the full original length (not the truncated length)

---

#### Scenario: Prompt ID correlated from chat.message

**Traces to**: User Story 5, Acceptance Scenario 5
**Category**: Happy Path

- **Given** `chat.message` fires with `input.messageID: "msg-42"`
- **When** the `opencode.user_prompt` event is emitted
- **Then** it includes `prompt.id=msg-42`
- **And** subsequent `api_request`, `tool_result`, and `tool_decision` events also include `prompt.id=msg-42` until the next `chat.message` fires

---

#### Scenario: Chat message hook output is not modified

**Traces to**: User Story 5, Acceptance Scenario 4
**Category**: Edge Case

- **Given** `chat.message` fires with `output.parts` containing text parts
- **When** the plugin's callback returns
- **Then** `output.message` and `output.parts` are unchanged

---

### Feature: Tool Permission Decision Events

#### Scenario: Permission decision emitted after user reply

**Traces to**: User Story 6, Acceptance Scenarios 1 and 2
**Category**: Happy Path

- **Given** `permission.ask` fires with `{ id: "perm-1", type: "write", title: "Write to file.ts" }`
- **And** the plugin records this permission without modifying `output.status`
- **When** `permission.replied` fires with `{ permissionID: "perm-1", response: "allow" }`
- **Then** an `opencode.tool_decision` event is emitted with:
  - `tool_name=write`
  - `decision=accept`
  - `source=user`

---

#### Scenario: Unknown permission reply is silently ignored

**Traces to**: User Story 6, Acceptance Scenario 3
**Category**: Edge Case

- **Given** no prior `permission.ask` with ID "perm-unknown"
- **When** `permission.replied` fires with `{ permissionID: "perm-unknown", response: "allow" }`
- **Then** no event is emitted and no error occurs

---

#### Scenario: Unexpected permission response emits unknown decision

**Traces to**: User Story 6, Acceptance Scenario 4
**Category**: Error Path

- **Given** `permission.ask` fires with `{ id: "perm-2", type: "bash", title: "Run command" }`
- **When** `permission.replied` fires with `{ permissionID: "perm-2", response: "maybe" }`
- **Then** an `opencode.tool_decision` event is emitted with:
  - `tool_name=bash`
  - `decision=unknown`
  - `source=user`

---

### Feature: Lines of Code Metrics

#### Scenario: LOC metrics emitted from session diff

**Traces to**: User Story 7, Acceptance Scenario 1
**Category**: Happy Path

- **Given** an active session
- **When** `session.diff` fires with `diff: [{ file: "main.ts", additions: 15, deletions: 3 }]`
- **Then** `opencode.lines_of_code.count` metrics are emitted:
  - `type=added`, value=15
  - `type=removed`, value=3

---

#### Scenario: Multiple files summed in single diff

**Traces to**: User Story 7, Acceptance Scenario 2
**Category**: Alternate Path

- **Given** `session.diff` fires with `diff: [{ file: "a.ts", additions: 10, deletions: 2 }, { file: "b.ts", additions: 5, deletions: 8 }]`
- **When** the plugin processes the diff
- **Then** `lines_of_code.count` emits `type=added` with value 15 and `type=removed` with value 10

---

#### Scenario: Zero additions or deletions still emitted

**Traces to**: User Story 7, Acceptance Scenario 3
**Category**: Edge Case

- **Given** `session.diff` fires with `diff: [{ file: "a.ts", additions: 5, deletions: 0 }]`
- **When** the plugin processes the diff
- **Then** `lines_of_code.count` emits `type=added` with value 5 and `type=removed` with value 0

---

#### Scenario: Empty diff array emits no metrics

**Traces to**: User Story 7, Acceptance Scenario 4
**Category**: Edge Case

- **Given** `session.diff` fires with `diff: []`
- **When** the plugin processes the diff
- **Then** no `opencode.lines_of_code.count` metrics are emitted

---

#### Scenario: Consecutive session.diff events produce cumulative totals

**Traces to**: User Story 7, Acceptance Scenario 6
**Category**: Happy Path

- **Given** an active session
- **And** a prior `session.diff` fired with `diff: [{ file: "a.ts", additions: 15, deletions: 3 }]`
- **When** a second `session.diff` fires with `diff: [{ file: "b.ts", additions: 10, deletions: 5 }]`
- **Then** the cumulative `opencode.lines_of_code.count` metric for `type=added` is 25 (15 + 10)
- **And** the cumulative `opencode.lines_of_code.count` metric for `type=removed` is 8 (3 + 5)

---

### Feature: Active Time Tracking

#### Scenario: Active time accumulates non-overlapping intervals

**Traces to**: User Story 8, Acceptance Scenarios 1 and 5
**Category**: Happy Path

- **Given** a session started at T=0
- **And** a tool executed from T=1000 to T=1500 (500ms)
- **And** an LLM response took from T=2000 to T=4500 (2500ms)
- **And** the intervals do not overlap
- **When** `opencode.active_time.total` is emitted
- **Then** the value is 3.0 seconds (500ms + 2500ms)

---

#### Scenario: Active time merges overlapping tool and LLM intervals

**Traces to**: User Story 8, Acceptance Scenario 4
**Category**: Edge Case

- **Given** a session started at T=0
- **And** a tool executed from T=1000 to T=3000 (2000ms)
- **And** an LLM response ran from T=2000 to T=4000 (2000ms)
- **When** `opencode.active_time.total` is emitted
- **Then** the value is 3.0 seconds (merged interval T=1000 to T=4000)
- **And** the value is NOT 4.0 seconds (which would be the raw sum)

---

#### Scenario: Active time stops on session idle

**Traces to**: User Story 8, Acceptance Scenario 3
**Category**: Alternate Path

- **Given** the last tool completed at T=5000
- **When** `session.idle` fires at T=5500
- **Then** active time does not increase after T=5000 until the next user prompt or tool execution

---

### Feature: Code Edit Decision Metrics

#### Scenario: Edit tool decision metric emitted

**Traces to**: User Story 9, Acceptance Scenario 1
**Category**: Happy Path

- **Given** a permission decision is made for a tool with type "write"
- **And** the target file is "component.tsx"
- **When** the plugin correlates the permission ask and reply
- **Then** a `opencode.code_edit_tool.decision` metric is emitted with `tool=write`, `decision=accept`

---

#### Scenario: Language attribute derived from file extension

**Traces to**: User Story 9, Acceptance Scenario 2
**Category**: Alternate Path

- **Given** `permission.ask` fires with `{ type: "write", pattern: "src/component.tsx" }`
- **When** the `opencode.code_edit_tool.decision` metric is emitted
- **Then** it includes `language=tsx` (extracted from the last `.` in the filename of `permission.pattern`)

---

#### Scenario: Non-edit tool decisions do not emit edit metric

**Traces to**: User Story 9, Acceptance Scenario 3
**Category**: Edge Case

- **Given** a permission decision is made for tool type "bash"
- **When** the plugin processes the decision
- **Then** no `opencode.code_edit_tool.decision` metric is emitted

---

#### Scenario: Language extracted from array pattern

**Traces to**: User Story 9, Acceptance Scenario 2
**Category**: Alternate Path

- **Given** `permission.ask` fires with `{ type: "write", pattern: ["src/a.ts", "src/b.py"] }`
- **When** the `opencode.code_edit_tool.decision` metric is emitted
- **Then** it includes `language=ts` (extracted from the first array element with a file extension)

---

### Feature: Session Error Events

#### Scenario: Session error event emitted

**Traces to**: User Story 11, Acceptance Scenario 1
**Category**: Error Path

- **Given** an active session
- **When** `session.error` fires with `{ message: "Provider connection lost", type: "connection" }`
- **Then** an `opencode.session_error` event is emitted with:
  - `error=Provider connection lost`
  - `error_type=connection`

---

#### Scenario: Session error with minimal data

**Traces to**: User Story 11, Acceptance Scenario 3
**Category**: Edge Case

- **Given** an active session
- **When** `session.error` fires with only `{ message: "Unknown error" }` (no type field)
- **Then** an `opencode.session_error` event is emitted with `error=Unknown error`
- **And** `error_type` is omitted

---

### Feature: Configuration & Privacy

#### Scenario: Environment variable configuration

**Traces to**: User Story 10, Acceptance Scenario 1
**Category**: Happy Path

- **Given** `OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:9317`
- **When** the plugin initializes
- **Then** telemetry is exported to `localhost:9317`

---

#### Scenario: Plugin config overrides environment variable

**Traces to**: User Story 10, Acceptance Scenario 2
**Category**: Alternate Path

- **Given** `OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4317`
- **And** opencode.json plugin config has `{ "endpoint": "http://localhost:9999" }`
- **When** the plugin initializes
- **Then** telemetry is exported to `localhost:9999`

---

#### Scenario: HTTP protocol selected via configuration

**Traces to**: User Story 10, Acceptance Scenario 3
**Category**: Alternate Path

- **Given** `OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf`
- **When** the plugin initializes
- **Then** it uses HTTP transport targeting port 4318

---

#### Scenario Outline: Export interval configuration

**Traces to**: User Story 10, Acceptance Scenarios 4 and 5
**Category**: Happy Path

- **Given** `<env_var>` is set to `<value>`
- **When** the plugin initializes
- **Then** the `<signal>` export interval is `<value>` milliseconds

**Examples**:

| env_var                      | value | signal  |
|------------------------------|-------|---------|
| OTEL_METRIC_EXPORT_INTERVAL  | 10000 | metrics |
| OTEL_LOGS_EXPORT_INTERVAL    | 3000  | logs    |

---

#### Scenario Outline: Privacy controls

**Traces to**: User Story 10, Acceptance Scenarios 6, 7, and 8
**Category**: Happy Path

- **Given** `<env_var>` is set to `<setting>`
- **When** a `<event_type>` event is emitted
- **Then** the `<attribute>` is `<inclusion>`

**Examples**:

| env_var               | setting | event_type  | attribute        | inclusion |
|-----------------------|---------|-------------|------------------|-----------|
| OTEL_LOG_USER_PROMPTS | 1       | user_prompt | prompt           | included  |
| OTEL_LOG_USER_PROMPTS | 0       | user_prompt | prompt           | excluded  |
| OTEL_LOG_TOOL_DETAILS | 1       | tool_result | tool_parameters  | included  |
| OTEL_LOG_TOOL_DETAILS | 0       | tool_result | tool_parameters  | excluded  |

---

## Test-Driven Development Plan

### Test Hierarchy

| Level       | Scope                                            | Purpose                                                    |
|-------------|--------------------------------------------------|------------------------------------------------------------|
| Unit        | Data mappers, config parsing, privacy filters, timing tracker, standard attributes, prompt.id correlation, active time interval merging, session state reset, message dedup | Validates transformation logic in isolation        |
| Integration | OTEL SDK initialization, metric/event emission to mock OTLP server, temporality verification, gRPC/HTTP fallback, shutdown | Validates the OTEL pipeline works end-to-end       |
| E2E         | Full plugin loaded in OpenCode, metrics arrive at cc-top | Validates the complete real-world flow              |

### Test Implementation Order

| Order | Test Name | Level | Traces to BDD Scenario | Description |
|-------|-----------|-------|------------------------|-------------|
| 1 | test_config_defaults | Unit | Plugin uses default configuration with SDK timeout | Default endpoint, protocol, intervals, 5s timeout are correct |
| 2 | test_config_env_vars | Unit | Environment variable configuration | Env vars override defaults |
| 3 | test_config_plugin_override | Unit | Plugin config overrides env var | Plugin config takes precedence over env var |
| 4 | test_config_protocol_selection | Unit | HTTP protocol selected | Protocol string maps to correct transport |
| 5 | test_privacy_prompt_included | Unit | Privacy controls (prompts) | OTEL_LOG_USER_PROMPTS=1 includes prompt text |
| 6 | test_privacy_prompt_excluded | Unit | Privacy controls (prompts) | OTEL_LOG_USER_PROMPTS unset excludes prompt text |
| 7 | test_privacy_tool_details_included | Unit | Privacy controls (tools) | OTEL_LOG_TOOL_DETAILS=1 includes tool params |
| 8 | test_privacy_tool_details_excluded | Unit | Privacy controls (tools) | OTEL_LOG_TOOL_DETAILS unset excludes tool params |
| 9 | test_map_assistant_message_to_token_metrics | Unit | Token metrics emitted on response | AssistantMessage.tokens maps to correct metric data points |
| 10 | test_map_assistant_message_to_cost_metric | Unit | Cost metric emitted on response | AssistantMessage.cost maps to cost metric |
| 11 | test_map_reasoning_tokens | Unit | Reasoning tokens emitted | tokens.reasoning > 0 produces type=reasoning data point |
| 12 | test_cumulative_token_counters | Unit | Cumulative counters across responses | Multiple messages produce running totals |
| 13 | test_skip_incomplete_message | Unit | Incomplete streaming message | No metrics emitted for message without time.completed |
| 14 | test_negative_cost_skipped | Unit | Negative cost skips emission | Negative cost skips metric, logs warning, preserves cumulative total |
| 15 | test_map_message_to_api_request_event | Unit | API request event emitted | AssistantMessage maps to api_request event attributes |
| 16 | test_map_message_error_to_api_error_event | Unit | API error event emitted with extended attributes | AssistantMessage with error maps to api_error with status_code, attempt |
| 17 | test_map_tool_success_to_tool_result_event | Unit | Successful tool execution | tool.execute.after data maps to success tool_result |
| 18 | test_map_tool_failure_to_tool_result_event | Unit | Failed tool execution | tool.execute.error data maps to failure tool_result |
| 19 | test_tool_duration_calculation | Unit | Tool timing | Duration computed from before/after timestamps |
| 20 | test_orphaned_timestamp_cleanup | Unit | Orphaned tool start timestamp is cleaned up | Stale entries evicted after 10 minutes on next callback |
| 21 | test_tool_result_decision_source_correlation | Unit | Tool result includes decision from permission correlation | callID correlation populates decision/source on tool_result |
| 22 | test_tool_parameters_truncation | Unit | Tool parameters truncated when exceeding size limit | JSON > 4KB truncated with suffix |
| 23 | test_map_chat_message_to_user_prompt_event | Unit | User prompt event | chat.message data maps to user_prompt event |
| 24 | test_prompt_length_calculation | Unit | User prompt length | Prompt length computed from text parts |
| 25 | test_prompt_id_correlation | Unit | Prompt ID correlated from chat.message | messageID stored and attached to subsequent events |
| 26 | test_map_permission_to_tool_decision_event | Unit | Permission decision emitted | permission.ask + permission.replied maps to tool_decision with source=user |
| 27 | test_unknown_permission_response | Unit | Unexpected permission response emits unknown decision | Non "allow"/"deny" response maps to decision=unknown |
| 28 | test_unknown_permission_reply_ignored | Unit | Unknown permission reply ignored | No event for unrecognized permission ID |
| 29 | test_map_session_diff_to_loc_metrics | Unit | LOC metrics from session diff | FileDiff array maps to added/removed metrics |
| 30 | test_loc_multiple_files_summed | Unit | Multiple files summed | Additions/deletions summed across files |
| 31 | test_loc_zero_values_emitted | Unit | Zero additions still emitted | Zero values produce metrics with value 0 |
| 32 | test_loc_empty_diff_no_metrics | Unit | Empty diff array emits no metrics | Empty array produces no LOC metrics |
| 33 | test_map_edit_permission_to_decision_metric | Unit | Edit tool decision metric | Edit/write permissions map to code_edit_tool.decision |
| 34 | test_language_from_file_extension | Unit | Language from file extension | .tsx -> tsx, .py -> py, etc. |
| 35 | test_non_edit_permission_no_decision_metric | Unit | Non-edit tool no metric | bash/read permissions don't produce edit metric |
| 36 | test_active_time_non_overlapping | Unit | Active time accumulates non-overlapping intervals | Non-overlapping tool and message durations summed correctly |
| 37 | test_active_time_overlapping_merge | Unit | Active time merges overlapping intervals | Overlapping tool+LLM intervals merged (union, not sum) |
| 38 | test_active_time_stops_on_idle | Unit | Active time stops on idle | Idle event stops accumulation |
| 39 | test_session_id_from_session_created | Unit | Plugin initializes and emits session count on session.created | Session.id from session.created used as session.id attribute |
| 40 | test_no_telemetry_before_session_created | Unit | No telemetry emitted before session.created | Hooks before session.created produce no emissions |
| 41 | test_resource_attributes | Unit | Resource attributes | service.name, service.version (from package.json), os.type, etc. correctly set |
| 42 | test_standard_attributes | Unit | Standard attributes included on all telemetry | terminal.type, model, app.version correctly populated |
| 43 | test_hook_outputs_not_modified | Unit | Plugin never modifies hook outputs | Before/after: output params unchanged |
| 44 | test_session_restart_state_reset | Unit | Session restart resets all state | Second session.created clears counters, pending maps, last-processed message ID |
| 45 | test_error_with_valid_tokens_emits_both | Unit | Error response with valid tokens emits both events | AssistantMessage with error AND tokens emits api_error + token/cost metrics |
| 46 | test_message_dedup_last_id | Unit | Duplicate message ID skipped | Second emission for same message ID is skipped via last-processed-ID tracking |
| 47 | test_tool_completion_without_start | Unit | Tool completion without prior start emits event without duration | after/error without prior before emits tool_result with duration_ms omitted |
| 48 | test_prompt_length_multipart | Unit | Multi-part prompt counts only TextPart characters | TextPart characters summed, FilePart excluded |
| 49 | test_language_from_permission_pattern | Unit | Language from permission.pattern file path | File extension extracted from permission.pattern string |
| 50 | test_otel_sdk_initialization | Integration | Plugin initializes and emits session count | SDK starts, session.created triggers metric to mock OTLP server |
| 51 | test_metrics_arrive_at_otlp_endpoint | Integration | Token/cost metrics arrive | Metrics with correct names and attributes received by mock server |
| 52 | test_events_arrive_at_otlp_endpoint | Integration | Events arrive | Log records with correct event names and attributes received |
| 53 | test_silent_failure_on_unreachable_endpoint | Integration | Plugin starts when endpoint unreachable | No errors thrown, OpenCode not blocked |
| 54 | test_grpc_transport | Integration | Default gRPC transport | Metrics delivered via gRPC protocol |
| 55 | test_http_transport | Integration | HTTP protocol selected | Metrics delivered via HTTP when configured |
| 56 | test_grpc_import_failure_fallback | Integration | gRPC import failure triggers immediate HTTP fallback | Simulated import error causes immediate fallback to HTTP/protobuf |
| 57 | test_grpc_timeout_fallback | Integration | gRPC initialization timeout triggers HTTP fallback | Simulated 5s timeout causes fallback to HTTP/protobuf |
| 58 | test_grpc_export_failure_no_fallback | Integration | Successful gRPC init uses SDK retry on export failure | Post-init export failure stays on gRPC, no protocol fallback |
| 59 | test_cumulative_emission_correctness | Integration | Cumulative counters across responses | Mock OTLP server receives cumulative values with correct running totals across 3+ emissions |
| 60 | test_graceful_shutdown_flush | Integration | Graceful shutdown flushes telemetry | forceFlush() exports buffered telemetry before process exits |
| 61 | test_full_session_flow_in_cc_top | E2E | Multiple scenarios | Start OpenCode, session.created triggers session count, send prompt, trigger tool, verify session appears in cc-top with tokens, cost, events, correct session.id |
| 62 | test_callback_error_handling | Unit | Hook callback error is caught and logged | Each hook callback wrapped in try/catch, error logged, returns normally |
| 63 | test_version_fallback_unknown | Unit | Plugin version defaults to unknown when package.json unavailable | Import failure → service.version and app.version set to "unknown" |
| 64 | test_malformed_endpoint_fallback | Unit | Malformed endpoint falls back to default | Malformed OTEL_EXPORTER_OTLP_ENDPOINT ignored, defaults used, warning logged |
| 65 | test_explicit_grpc_protocol_fallback | Integration | Explicit gRPC protocol still falls back to HTTP on import failure | OTEL_EXPORTER_OTLP_PROTOCOL=grpc + import failure → HTTP fallback |
| 66 | test_plugin_initialized_event | Unit | Plugin emits initialization diagnostic event | opencode.plugin.initialized event with exporter_type, plugin_version, endpoint |
| 67 | test_pre_session_hooks_ignored | Unit | Pre-session hooks do not accumulate state | Hooks before session.created produce no state changes |
| 68 | test_prompt_text_multipart_with_privacy | Unit | Multi-part prompt with full text when privacy enabled | OTEL_LOG_USER_PROMPTS=1 + multi-part → TextParts concatenated with no separator |
| 69 | test_prompt_text_truncation | Unit | Very long prompt text is truncated when privacy enabled | Prompt > 65536 chars truncated with ...[truncated] suffix |
| 70 | test_loc_cumulative_consecutive_diffs | Unit | Consecutive session.diff events produce cumulative totals | Two diffs produce running total, not individual deltas |
| 71 | test_partial_token_object_defaults | Unit | Partial token object defaults missing fields to 0 | Missing cache/reasoning fields treated as 0 |
| 72 | test_terminal_type_normalization | Unit | Standard attributes — terminal.type normalization | Raw TERM_PROGRAM value lowercased |
| 73 | test_language_from_array_pattern | Unit | Language extracted from array pattern | Array pattern → language from first element with extension |
| 74 | test_edit_write_tool_type_matching | Unit | Edit/write tool type matching | Only permission.type 'write' or 'edit' emits code_edit_tool.decision |
| 75 | test_session_error_event | Unit | Session error event emitted | session.error → opencode.session_error event with error and error_type |
| 76 | test_session_error_minimal | Unit | Session error with minimal data | session.error with message only → error_type omitted |

### Test Datasets

#### Dataset: AssistantMessage Token Mapping

| # | Input (AssistantMessage.tokens) | time.completed | Boundary Type | Expected Output (metric data points) | Traces to | Notes |
|---|------|------|---------------|------|-----------|-------|
| 1 | `{ input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } }` | set (1234567890) | Zero | All data points with value 0 | BDD: Token metrics emitted | Zero tokens valid |
| 2 | `{ input: 1, output: 1, reasoning: 0, cache: { read: 0, write: 0 } }` | set (1234567890) | Min | type=input val=1, type=output val=1 | BDD: Token metrics emitted | Minimum meaningful |
| 3 | `{ input: 200000, output: 8192, reasoning: 50000, cache: { read: 180000, write: 10000 } }` | set (1234567890) | Typical Opus | 5 data points with correct values | BDD: Token metrics + reasoning | Realistic Opus 4.6 usage |
| 4 | `{ input: 1000000, output: 100000, reasoning: 500000, cache: { read: 900000, write: 200000 } }` | set (1234567890) | Very large | All data points with large values | BDD: Token metrics emitted | Stress test counter capacity |
| 5 | `tokens` field undefined or null | undefined | Missing | No metrics emitted | BDD: Incomplete streaming message | Incomplete message — time.completed not set |
| 6 | `{ input: 100, output: 50 }` (no cache or reasoning fields) | set (1234567890) | Partial | type=input val=100, type=output val=50, cache/reasoning treated as 0 | BDD: Token metrics emitted | Complete message with partial token object — missing sub-fields default to 0 |
| 7 | `{ input: 500, output: 100, cache: { read: 200, write: 0 } }` + error set | set (1234567890) | Error+data | Token metrics emitted AND api_error event emitted | BDD: Error response with valid tokens | Both paths fire when error AND tokens present |

#### Dataset: Cost Calculation

| # | Input (AssistantMessage.cost) | Model | Expected cost_usd | Traces to | Notes |
|---|------|-------|------|-----------|-------|
| 1 | 0 | claude-opus-4-6 | 0 | BDD: Cost metric emitted | Zero cost valid |
| 2 | 0.0001 | claude-opus-4-6 | 0.0001 | BDD: Cost metric emitted | Very small cost |
| 3 | 0.0425 | claude-opus-4-6 | 0.0425 | BDD: Cost metric emitted | Typical cost |
| 4 | 5.50 | claude-opus-4-6 | 5.50 | BDD: Cost metric emitted | Large response |
| 5 | -1 | claude-opus-4-6 | Skip emission, log warning | BDD: Negative cost skips emission | Invalid negative — cumulative total unchanged |

#### Dataset: Tool Duration Timing

| # | Before timestamp (ms) | After timestamp (ms) | Expected duration_ms | Traces to | Notes |
|---|------|------|------|-----------|-------|
| 1 | 1000 | 1000 | 0 | BDD: Successful tool execution | Instant execution |
| 2 | 1000 | 1050 | 50 | BDD: Successful tool execution | Fast tool (read) |
| 3 | 1000 | 6000 | 5000 | BDD: Failed tool execution | Timeout-range |
| 4 | 1000 | 61000 | 60000 | BDD: Successful tool execution | Very long tool (bash) |
| 5 | 1000 | undefined | No event | BDD: Orphaned before hook | Before fired, no after |
| 6 | 1000 (callID "x") reused after eviction | 2000 | 1000 | BDD: Orphaned cleanup | Fresh before/after after stale entry evicted |
| 7 | undefined (no before) | 2000 | duration_ms omitted | BDD: Tool completion without prior start | After fired without prior before — event emitted, duration omitted |

#### Dataset: Orphaned Timestamp Cleanup

| # | callID | Before time (ms) | Sweep trigger time (ms) | Expected | Traces to | Notes |
|---|--------|-------------------|------------------------|----------|-----------|-------|
| 1 | "stale-1" | T=0 | T=599999 (9m59s) | Entry still present | BDD: Orphaned cleanup | Just under threshold |
| 2 | "stale-2" | T=0 | T=600001 (10m+) | Entry evicted | BDD: Orphaned cleanup | Just over threshold |
| 3 | "stale-3" | T=0 | T=900000 (15m) | Entry evicted | BDD: Orphaned cleanup | Well past threshold |

#### Dataset: User Prompt Privacy

| # | OTEL_LOG_USER_PROMPTS | Prompt text | Expected attributes | Traces to | Notes |
|---|------|------|------|-----------|-------|
| 1 | unset | "Fix bug" | `{ prompt_length: 7 }` | BDD: Prompt length only | Default privacy |
| 2 | "0" | "Fix bug" | `{ prompt_length: 7 }` | BDD: Prompt length only | Explicit off |
| 3 | "1" | "Fix bug" | `{ prompt_length: 7, prompt: "Fix bug" }` | BDD: Full text | Explicit on |
| 4 | "1" | "" | `{ prompt_length: 0, prompt: "" }` | BDD: Full text | Empty prompt |
| 5 | "1" | "a".repeat(100000) | `{ prompt_length: 100000, prompt: "aaa...[truncated]" }` (truncated to 65536 chars) | BDD: Very long prompt text is truncated | Very long prompt — truncated |
| 6 | "1" | multi-part: `[{ type: "text", text: "Fix: " }, { type: "file", path: "a.ts" }, { type: "text", text: "in login" }]` | `{ prompt_length: 13, prompt: "Fix: in login" }` | BDD: Multi-part prompt with full text when privacy enabled | TextParts concatenated, no separator |

#### Dataset: Lines of Code Diff Mapping

| # | Input (FileDiff array) | Expected added | Expected removed | Traces to | Notes |
|---|------|------|------|-----------|-------|
| 1 | `[]` | No metric emitted | No metric emitted | BDD: Empty diff array | Nothing changed |
| 2 | `[{ additions: 1, deletions: 0 }]` | 1 | 0 | BDD: Zero deletions | Add only |
| 3 | `[{ additions: 0, deletions: 5 }]` | 0 | 5 | BDD: Zero additions | Delete only |
| 4 | `[{ additions: 10, deletions: 2 }, { additions: 5, deletions: 8 }]` | 15 | 10 | BDD: Multiple files | Summed |
| 5 | `[{ additions: 10000, deletions: 9000 }]` | 10000 | 9000 | BDD: LOC metrics | Large refactor |
| 6 | `[{ additions: undefined, deletions: NaN }]` | 0 | 0 | BDD: LOC metrics | Invalid values treated as 0 |
| 7 | First diff: `[{ additions: 15, deletions: 3 }]`, then second diff: `[{ additions: 10, deletions: 5 }]` | 25 (cumulative) | 8 (cumulative) | BDD: Consecutive diffs cumulative | Running totals across session |

#### Dataset: Configuration Resolution

| # | Env var | Plugin config | Expected value | Traces to | Notes |
|---|------|------|------|-----------|-------|
| 1 | unset | unset | `localhost:4317` | BDD: Default config | Defaults |
| 2 | `http://localhost:9317` | unset | `localhost:9317` | BDD: Env var config | Env var used |
| 3 | `http://localhost:4317` | `http://localhost:9999` | `localhost:9999` | BDD: Plugin override | Plugin wins |
| 4 | unset | `http://collector:4317` | `collector:4317` | BDD: Plugin override | Plugin without env |

#### Dataset: Permission to Tool Decision Mapping

| # | permission.type | permission.replied.response | Expected decision | Expected tool_name | Traces to | Notes |
|---|------|------|------|------|-----------|-------|
| 1 | "write" | "allow" | accept | write | BDD: Permission decision | Accept write |
| 2 | "bash" | "deny" | reject | bash | BDD: Permission decision | Reject bash |
| 3 | "read_file" | "allow" | accept | read_file | BDD: Permission decision | Accept read |
| 4 | "write" | "deny" | reject | write | BDD: Permission decision | Reject write |
| 5 | "bash" | "maybe" | unknown | bash | BDD: Unexpected permission response | Unexpected value |
| 6 | "write" | "" | unknown | write | BDD: Unexpected permission response | Empty string |
| 7 | "read_file" | "yes" | unknown | read_file | BDD: Unexpected permission response | Non-standard value |

#### Dataset: API Error Attributes

| # | Error type | Error fields | Expected status_code | Expected attempt | Traces to | Notes |
|---|------|------|------|------|-----------|-------|
| 1 | ApiError | `{ type: "api", message: "rate_limit", status: 429 }` | 429 | 0 | BDD: API error with status | HTTP status extractable |
| 2 | ApiError | `{ type: "api", message: "server_error", status: 500 }` | 500 | 0 | BDD: API error with status | Server error |
| 3 | UnknownError | `{ type: "unknown", message: "Connection reset" }` | omitted | 0 | BDD: API error without status | No status on error type |
| 4 | ProviderAuthError | `{ type: "auth", message: "Invalid API key" }` | omitted | 0 | BDD: API error without status | Auth error, no HTTP status |
| 5 | ApiError + valid tokens | `{ type: "api", message: "rate_limit", status: 429 }` + `tokens: { input: 500, output: 100 }` + `cost: 0.02` | 429 | 0 | BDD: Error response with valid tokens | Error AND token/cost data — both emitted |

#### Dataset: File Extension to Language Mapping

| # | Source field | File path / pattern value | Expected language | Traces to | Notes |
|---|------|------|------|-----------|-------|
| 1 | permission.pattern | "src/main.ts" | ts | BDD: Language from extension | TypeScript, from pattern |
| 2 | permission.pattern | "src/app.tsx" | tsx | BDD: Language from extension | React TSX, from pattern |
| 3 | permission.metadata.path | "/home/user/script.py" | py | BDD: Language from extension | Python, from metadata |
| 4 | permission.pattern | "styles/style.css" | css | BDD: Language from extension | CSS, from pattern |
| 5 | permission.pattern | "Makefile" | omitted | BDD: Language from extension | No extension — language omitted |
| 6 | permission.pattern | ".gitignore" | omitted | BDD: Language from extension | Dot file, no recognizable extension — language omitted |
| 7 | neither available | (no pattern, no metadata.path) | omitted | BDD: Language from extension | No file path available — language omitted |
| 8 | permission.pattern (array) | `["src/a.ts", "src/b.py"]` | ts | BDD: Language extracted from array pattern | Array — first element with extension |
| 9 | permission.pattern (array) | `["Makefile", "README"]` | omitted | BDD: Language extracted from array pattern | Array — no element has extension |

#### Dataset: Active Time Interval Merging

| # | Activity intervals | Expected active time (seconds) | Traces to | Notes |
|---|------|------|-----------|-------|
| 1 | Tool: T=1000-1500, LLM: T=2000-4500 | 3.0 | BDD: Active time non-overlapping | No overlap, simple sum |
| 2 | Tool: T=1000-3000, LLM: T=2000-4000 | 3.0 | BDD: Active time overlapping merge | Overlapping, merged to T=1000-4000 |
| 3 | Tool: T=1000-2000, LLM: T=1000-2000 | 1.0 | BDD: Active time overlapping merge | Fully overlapping, merged to T=1000-2000 |
| 4 | Tool: T=1000-5000, LLM: T=2000-3000 | 4.0 | BDD: Active time overlapping merge | Contained within, merged to T=1000-5000 |
| 5 | No activity | 0.0 | BDD: Active time non-overlapping | No intervals |

#### Dataset: User Prompt Multi-Part

| # | output.parts | Expected prompt_length | Traces to | Notes |
|---|------|------|-----------|-------|
| 1 | `[{ type: "text", text: "Fix bug" }]` | 7 | BDD: User prompt event | Single TextPart |
| 2 | `[{ type: "text", text: "Fix: " }, { type: "file", path: "a.ts" }, { type: "text", text: "in login" }]` | 13 | BDD: Multi-part prompt | TextParts only, FilePart excluded |
| 3 | `[{ type: "file", path: "a.ts" }]` | 0 | BDD: Multi-part prompt | No TextParts — length is 0 |
| 4 | `[]` | 0 | BDD: Multi-part prompt | Empty parts — length is 0 |

#### Dataset: Terminal Type Normalization

| # | TERM_PROGRAM value | Expected terminal.type | Traces to | Notes |
|---|------|------|-----------|-------|
| 1 | `"iTerm2"` | `"iterm2"` | BDD: Standard attributes | Lowercased |
| 2 | `"vscode"` | `"vscode"` | BDD: Standard attributes | Already lowercase |
| 3 | `"iTerm.app"` | `"iterm.app"` | BDD: Standard attributes | Lowercased with dot |
| 4 | `"WarpTerminal"` | `"warpterminal"` | BDD: Standard attributes | Lowercased |
| 5 | unset | `"unknown"` | BDD: Standard attributes | Fallback |
| 6 | `""` | `"unknown"` | BDD: Standard attributes | Empty string treated as unset |

#### Dataset: Partial Token Object Defaults

| # | Input (AssistantMessage.tokens) | time.completed | Expected Output | Traces to | Notes |
|---|------|------|------|-----------|-------|
| 1 | `{ input: 100, output: 50 }` (no cache, no reasoning) | set | input=100, output=50, cacheRead=0, cacheCreation=0, reasoning not emitted | BDD: Token metrics emitted | Missing cache object defaults to 0 |
| 2 | `{ input: 100, output: 50, cache: {} }` (cache object present but empty) | set | input=100, output=50, cacheRead=0, cacheCreation=0 | BDD: Token metrics emitted | Empty cache sub-fields default to 0 |
| 3 | `{ input: 100, output: 50, cache: { read: 200 } }` (cache.write missing) | set | input=100, output=50, cacheRead=200, cacheCreation=0 | BDD: Token metrics emitted | Partial cache defaults write to 0 |
| 4 | `{ input: 100, output: 50, reasoning: null }` | set | input=100, output=50, reasoning not emitted (null treated as 0) | BDD: Token metrics emitted | Null reasoning treated as 0 |

### Regression Test Requirements

> No regression impact — new capability. The OpenCode OTEL plugin is an entirely new npm package. It does not modify any existing OpenCode code, cc-top code, or other systems.
>
> Integration seams protected by:
> - OpenCode's existing plugin system tests (confirm plugin loading still works)
> - cc-top's existing OTLP receiver tests (confirm it can still receive standard OTLP data)

---

## Functional Requirements

- **FR-001**: Plugin MUST initialize the OpenTelemetry SDK and configure an OTLP exporter on load. If the gRPC exporter module fails to import (indicating Bun runtime incompatibility), the plugin MUST immediately fall back to the HTTP/protobuf exporter. If the gRPC exporter loads but SDK initialization does not complete within 5 seconds, the plugin MUST abort gRPC and fall back to HTTP/protobuf. If gRPC initialization succeeds, subsequent export failures are handled by the OTEL SDK's retry/backoff and do NOT trigger protocol fallback.
- **FR-002**: Plugin MUST use the `Session.id` from the `session.created` event as `session.id` and include it on all metrics and events.
- **FR-003**: Plugin MUST emit an `opencode.session.count` metric upon receiving the `session.created` event.
- **FR-004**: Plugin MUST emit `opencode.token.usage` cumulative counter metrics (using cumulative temporality) with type breakdown (input, output, cacheRead, cacheCreation) on each completed LLM response.
- **FR-005**: Plugin MUST emit an `opencode.token.usage` metric with `type=reasoning` when reasoning tokens are present.
- **FR-006**: Plugin MUST emit an `opencode.cost.usage` cumulative counter metric (using cumulative temporality) using the `AssistantMessage.cost` value directly on each completed LLM response.
- **FR-007**: Plugin MUST emit an `opencode.api_request` event (OTLP Log Record) with model, cost, tokens, and duration on each completed LLM response.
- **FR-008**: Plugin MUST emit an `opencode.api_error` event when the LLM response contains an error, including `model`, `error`, `duration_ms`, `status_code` (extracted from `ApiError` type when available, otherwise omitted), and `attempt` (set to 0, signaling unknown attempt number — the plugin cannot observe retry behavior).
- **FR-009**: Plugin MUST emit an `opencode.tool_result` event on tool execution completion with tool name, success/failure, duration, and optionally `decision` and `source` when permission correlation is available via `callID`.
- **FR-010**: Plugin MUST emit an `opencode.user_prompt` event on user prompt submission with `prompt_length` computed as the sum of character lengths of all `TextPart` elements in `output.parts`. `FilePart`, `ImagePart`, and other non-text parts are excluded.
- **FR-011**: Plugin MUST emit an `opencode.tool_decision` event when a permission decision is made, correlating `permission.ask` with `permission.replied`, including `source=user`. Response values MUST be mapped: "allow" -> "accept", "deny" -> "reject", any other value -> "unknown".
- **FR-012**: Plugin MUST emit `opencode.lines_of_code.count` metrics from `session.diff` events with type=added and type=removed. The plugin MUST maintain running totals of additions and deletions. Each `session.diff` event adds to the cumulative total, and the metric emission reflects the session total, not the individual diff delta. Empty diff arrays produce no metrics. Undefined/NaN values are treated as 0.
- **FR-013**: Plugin MUST emit an `opencode.active_time.total` cumulative counter reflecting the sum of non-overlapping (merged) intervals of tool execution and LLM response durations. Overlapping intervals MUST be merged (union, not sum). Emitted on each metric export interval.
- **FR-014**: Plugin MUST emit an `opencode.code_edit_tool.decision` metric when `permission.type` matches `"write"` or `"edit"` (case-sensitive). All other `permission.type` values are excluded. Language MUST be extracted from `permission.pattern` (when string containing a file path) or `permission.metadata.path`. When `permission.pattern` is an array, extract the language from the first element that contains a file extension. If no element has a file extension, fall back to `permission.metadata.path`. Extension is everything after the last `.` in the filename. If no file path is available or the file has no extension, `language` is omitted.
- **FR-015**: Plugin MUST include resource attributes on all telemetry: `service.name` ("opencode"), `service.version` (from plugin's package.json, or `"unknown"` if unavailable), `os.type`, `os.version`, `host.arch`. Plugin MUST determine its version by importing its own package.json at module scope (e.g., `import pkg from './package.json'`). If the import fails, version MUST default to `"unknown"`.
- **FR-016**: Plugin MUST NOT modify any hook output parameters (strictly passive observer).
- **FR-017**: Plugin MUST NOT block OpenCode startup if the OTLP endpoint is unreachable or the SDK initialization times out.
- **FR-018**: Plugin MUST read configuration from standard OTEL environment variables.
- **FR-019**: Plugin SHOULD allow opencode.json plugin config to override environment variables.
- **FR-020**: Plugin MUST respect `OTEL_LOG_USER_PROMPTS` — include prompt text only when set to "1". When enabled, the `prompt` attribute contains the concatenation of all `TextPart` texts joined with no separator. Non-text parts are excluded. If the concatenated text exceeds 65,536 characters, it MUST be truncated to 65,536 characters with `...[truncated]` appended.
- **FR-021**: Plugin MUST respect `OTEL_LOG_TOOL_DETAILS` — include tool parameters only when set to "1". JSON exceeding 4096 characters (`string.length`) MUST be truncated with a `...[truncated]` suffix. **Note**: In the OpenCode plugin, this enables full tool argument serialization (which may include file paths, shell commands, or file contents), broader in scope than Claude Code's usage which controls MCP metadata inclusion.
- **FR-022**: Plugin MUST NOT emit metrics for incomplete/streaming messages (only completed AssistantMessages).
- **FR-023**: Plugin MUST catch all internal errors to prevent disrupting OpenCode operation. Each hook callback MUST be wrapped in a try/catch that logs the error via the plugin's internal logger and returns normally.
- **FR-024**: Plugin MUST include OpenCode-specific extended attributes where available (reasoning tokens, providerID).
- **FR-025**: All metric and event names MUST use the `opencode.*` prefix (e.g., `opencode.token.usage`, `opencode.api_request`).
- **FR-026**: Plugin MUST include standard attributes on all telemetry: `terminal.type` (from `TERM_PROGRAM` env var, lowercased; falls back to `"unknown"` when unset or empty), `model` (last seen `AssistantMessage.modelID`), `app.version` (plugin version, or `"unknown"` if unavailable). Attributes `organization.id`, `user.account_uuid`, `user.id`, and `speed` are not applicable and MUST be omitted.
- **FR-027**: Plugin SHOULD include `prompt.id` on all events within the scope of a single user prompt, using `chat.message.input.messageID` when available. Updated on each `chat.message` callback.
- **FR-028**: Plugin SHOULD call `forceFlush()` on the meter provider and logger provider during shutdown to ensure the final telemetry batch is exported.
- **FR-029**: Plugin MUST apply a 5-second timeout on OTEL SDK initialization to prevent blocking OpenCode startup.
- **FR-030**: Plugin MUST evict orphaned start-timestamp entries after 10 minutes (600,000ms). The plugin MUST sweep the pending map on each `tool.execute.after` or `tool.execute.error` callback, removing entries older than the threshold.
- **FR-031**: Plugin MUST use cumulative temporality for all Sum instruments. The plugin MUST NOT set `OTEL_EXPORTER_OTLP_METRICS_TEMPORALITY_PREFERENCE`.
- **FR-032**: Plugin MUST truncate `tool_parameters` JSON to 4096 characters (`string.length`) when `OTEL_LOG_TOOL_DETAILS=1` and the serialized JSON exceeds that limit, appending `...[truncated]`.
- **FR-033**: Plugin MUST skip cost metric emission when `AssistantMessage.cost` is negative, log a warning internally, and preserve the cumulative cost total unchanged.
- **FR-034**: Plugin MUST NOT emit any telemetry before the `session.created` event fires and provides a `Session.id`. All hooks that fire before `session.created` MUST be silently ignored. No state (counters, pending maps, timestamps) should be accumulated before a session is active.
- **FR-035**: When `session.created` fires a second time, the plugin MUST reset all cumulative counters to 0, clear the pending start-timestamp map, clear pending permission records, clear the last-processed message ID, and update `session.id` to the new value.
- **FR-036**: Plugin MUST track the last processed `AssistantMessage.id` to prevent duplicate metric/event emissions for the same completed message. Since `message.updated` fires sequentially for the same message, tracking just the last ID is sufficient.
- **FR-037**: When `tool.execute.after` or `tool.execute.error` fires for a `callID` with no pending start timestamp, the plugin MUST still emit the `opencode.tool_result` event with `duration_ms` omitted.
- **FR-038**: When an `AssistantMessage` has both an `error` field set AND valid `tokens`/`cost` data, the plugin MUST emit both the `opencode.api_error` event AND the token/cost metrics.
- **FR-039**: Plugin MUST compute `prompt_length` as the sum of character lengths of `TextPart` elements only. Non-text parts (`FilePart`, `ImagePart`, etc.) MUST be excluded.
- **FR-040**: When `AssistantMessage.tokens` sub-fields (`reasoning`, `cache`, `cache.read`, `cache.write`) are `undefined` or `null`, the plugin MUST treat them as 0.
- **FR-041**: When `OTEL_EXPORTER_OTLP_ENDPOINT` is set to a malformed value (not a valid URL, or empty string), the plugin MUST ignore it, fall back to the default endpoint, and log a warning.
- **FR-042**: When `OTEL_EXPORTER_OTLP_PROTOCOL` is explicitly set to `grpc` but the gRPC exporter module fails to import, the plugin MUST still fall back to HTTP/protobuf. Explicit protocol configuration does not prevent fallback.
- **FR-043**: Plugin MUST emit an `opencode.plugin.initialized` event after successful initialization and `session.created`, with attributes: `exporter_type` (`"grpc"` or `"http"`), `plugin_version`, and `endpoint`.
- **FR-044**: Plugin MUST emit an `opencode.session_error` event when `session.error` fires (after `session.created`), with attributes: `error` (message text) and `error_type` (error type/class, when available; omitted otherwise).
- **FR-045**: Plugin MUST normalize `TERM_PROGRAM` by lowercasing the raw value. Empty string MUST be treated as unset (falls back to `"unknown"`).
- **FR-046**: After merging active time intervals, fully-past intervals SHOULD be collapsed into a single cumulative seconds value. Only the most recent open interval(s) should be kept in the list to prevent unbounded growth.

---

## Success Criteria

- **SC-001**: cc-top displays an OpenCode session entry within 10 seconds of OpenCode starting with the plugin loaded.
- **SC-002**: Token counts in cc-top for an OpenCode session match the token counts visible in OpenCode's own display (within 1 export interval tolerance).
- **SC-003**: Cost accumulation in cc-top matches `AssistantMessage.cost` values summed across the session.
- **SC-004**: All 5 event types (user_prompt, api_request, api_error, tool_result, tool_decision) appear in cc-top's event stream during a typical coding session.
- **SC-005**: OpenCode startup time increases by no more than 500ms with the plugin loaded vs without.
- **SC-006**: When the OTLP endpoint is unreachable, OpenCode operates identically to when the plugin is not loaded (no errors, no slowdown).
- **SC-007**: Side-by-side comparison: an OpenCode session produces telemetry that cc-top can display alongside a Claude Code session. Specifically: (a) cc-top shows `session.count`, `token.usage`, `cost.usage`, `active_time.total`, `lines_of_code.count` metrics; (b) cc-top shows `api_request`, `api_error`, `user_prompt`, `tool_result`, `tool_decision` events; (c) all telemetry includes `session.id`, `terminal.type`, `model`, `app.version` attributes; (d) attributes documented as "Omitted" in Standard Attributes (`organization.id`, `user.account_uuid`, `user.id`, `speed`) are absent; (e) metric names use the `opencode.*` prefix (not `claude_code.*`).
- **SC-008**: 100% of unit and integration tests pass in CI before any release.
- **SC-009**: LOC metrics in cc-top match `session.diff` FileDiff data from OpenCode.
- **SC-010**: cc-top correctly computes deltas from the plugin's cumulative counter emissions across 3+ consecutive metric exports (no double-counting, no missed values).

---

## Traceability Matrix

| Requirement | User Story | BDD Scenario(s) | Test Name(s) |
|-------------|-----------|------------------|---------------|
| FR-001 | US-1 | Plugin uses default gRPC configuration; gRPC import failure triggers immediate HTTP fallback; gRPC initialization timeout triggers HTTP fallback; Successful gRPC init uses SDK retry | test_otel_sdk_initialization, test_config_defaults, test_grpc_import_failure_fallback, test_grpc_timeout_fallback, test_grpc_export_failure_no_fallback |
| FR-002 | US-1 | Plugin initializes and emits session count on session.created | test_session_id_from_session_created |
| FR-003 | US-1 | Plugin initializes and emits session count on session.created | test_otel_sdk_initialization |
| FR-004 | US-2 | Token metrics emitted on response; Cumulative token counters | test_map_assistant_message_to_token_metrics, test_cumulative_token_counters |
| FR-005 | US-2 | Reasoning tokens emitted | test_map_reasoning_tokens |
| FR-006 | US-2 | Cost metric emitted on response | test_map_assistant_message_to_cost_metric |
| FR-007 | US-3 | API request event emitted | test_map_message_to_api_request_event |
| FR-008 | US-3 | API error event emitted with extended attributes; API error without extractable status code | test_map_message_error_to_api_error_event, test_error_with_valid_tokens_emits_both |
| FR-009 | US-4 | Successful tool execution; Tool result includes decision from permission correlation; Tool completion without prior start | test_map_tool_success_to_tool_result_event, test_map_tool_failure_to_tool_result_event, test_tool_result_decision_source_correlation, test_tool_completion_without_start |
| FR-010 | US-5 | User prompt event with length only; Multi-part prompt counts only TextPart characters | test_map_chat_message_to_user_prompt_event, test_prompt_length_multipart |
| FR-011 | US-6 | Permission decision emitted; Unexpected permission response emits unknown decision | test_map_permission_to_tool_decision_event, test_unknown_permission_response |
| FR-012 | US-7 | LOC metrics from session diff; Consecutive session.diff events produce cumulative totals; Empty diff array emits no metrics | test_map_session_diff_to_loc_metrics, test_loc_multiple_files_summed, test_loc_empty_diff_no_metrics, test_loc_cumulative_consecutive_diffs |
| FR-013 | US-8 | Active time accumulates non-overlapping intervals; Active time merges overlapping intervals; Active time stops on idle | test_active_time_non_overlapping, test_active_time_overlapping_merge, test_active_time_stops_on_idle |
| FR-014 | US-9 | Edit tool decision metric; Language attribute derived from file extension; Language extracted from array pattern; Non-edit tool no metric | test_map_edit_permission_to_decision_metric, test_language_from_permission_pattern, test_language_from_array_pattern, test_edit_write_tool_type_matching |
| FR-015 | US-1 | Plugin emits required resource attributes; Plugin version defaults to unknown when package.json unavailable | test_resource_attributes, test_version_fallback_unknown |
| FR-016 | US-1 | Plugin never modifies hook outputs | test_hook_outputs_not_modified |
| FR-017 | US-1 | Plugin starts when endpoint unreachable; gRPC import failure triggers immediate HTTP fallback; gRPC initialization timeout triggers HTTP fallback | test_silent_failure_on_unreachable_endpoint, test_grpc_import_failure_fallback, test_grpc_timeout_fallback |
| FR-018 | US-10 | Env var configuration | test_config_env_vars |
| FR-019 | US-10 | Plugin config overrides env var | test_config_plugin_override |
| FR-020 | US-5, US-10 | Privacy controls (prompts); Multi-part prompt with full text when privacy enabled; Very long prompt text is truncated | test_privacy_prompt_included, test_privacy_prompt_excluded, test_prompt_text_multipart_with_privacy, test_prompt_text_truncation |
| FR-021 | US-4, US-10 | Privacy controls (tools); Tool parameters truncated | test_privacy_tool_details_included, test_privacy_tool_details_excluded, test_tool_parameters_truncation |
| FR-022 | US-2 | Incomplete streaming message | test_skip_incomplete_message |
| FR-023 | US-1 | Hook callback error is caught and logged; Plugin starts when endpoint unreachable; All error path scenarios | test_callback_error_handling, test_silent_failure_on_unreachable_endpoint, test_unknown_permission_reply_ignored |
| FR-024 | US-2, US-3 | Reasoning tokens emitted; Provider ID attribute | test_map_reasoning_tokens, test_map_message_to_api_request_event |
| FR-025 | All | All scenarios | All tests (naming convention enforced in metric/event creation) |
| FR-026 | US-1 | Standard attributes included on all telemetry | test_standard_attributes |
| FR-027 | US-5 | Prompt ID correlated from chat.message | test_prompt_id_correlation |
| FR-028 | US-1 | Graceful shutdown flushes telemetry | test_graceful_shutdown_flush |
| FR-029 | US-1 | gRPC initialization timeout triggers HTTP fallback | test_config_defaults, test_grpc_timeout_fallback |
| FR-030 | US-4 | Orphaned tool start timestamp is cleaned up | test_orphaned_timestamp_cleanup |
| FR-031 | US-2 | Cumulative counters across responses | test_cumulative_token_counters, test_temporality_cumulative_with_cc_top |
| FR-032 | US-4 | Tool parameters truncated when exceeding size limit | test_tool_parameters_truncation |
| FR-033 | US-2 | Negative cost skips emission | test_negative_cost_skipped |
| FR-034 | US-1 | No telemetry emitted before session.created; Pre-session hooks do not accumulate state | test_no_telemetry_before_session_created, test_pre_session_hooks_ignored |
| FR-035 | US-1 | Session restart resets all state | test_session_restart_state_reset |
| FR-036 | US-2 | Duplicate message ID skipped | test_message_dedup_last_id |
| FR-037 | US-4 | Tool completion without prior start emits event without duration | test_tool_completion_without_start |
| FR-038 | US-2, US-3 | Error response with valid tokens emits both events | test_error_with_valid_tokens_emits_both |
| FR-039 | US-5 | Multi-part prompt counts only TextPart characters | test_prompt_length_multipart |
| FR-040 | US-2 | Token metrics emitted (partial token object) | test_partial_token_object_defaults |
| FR-041 | US-1, US-10 | Malformed endpoint falls back to default | test_malformed_endpoint_fallback |
| FR-042 | US-1 | Explicit gRPC protocol still falls back to HTTP on import failure | test_explicit_grpc_protocol_fallback |
| FR-043 | US-1 | Plugin emits initialization diagnostic event | test_plugin_initialized_event |
| FR-044 | US-11 | Session error event emitted; Session error with minimal data | test_session_error_event, test_session_error_minimal |
| FR-045 | US-1 | Standard attributes included on all telemetry | test_terminal_type_normalization |
| FR-046 | US-8 | Active time merges overlapping intervals | test_active_time_overlapping_merge |

---

## Ambiguity Warnings

All ambiguities from the original spec, review 1, and review 2 have been reviewed. Resolved items are documented in Clarifications. Remaining items deferred to implementation:

| # | What's Ambiguous | Accepted Assumption | Risk |
|---|------------------|---------------------|------|
| 1 | **message.updated firing pattern**: Does this fire once on completion or incrementally during streaming? | Check for `time.completed` being set to detect completion. Track the last processed message ID to prevent duplicates. | Low — defensive check handles both patterns. |
| 2 | **session.diff firing frequency**: Per edit, per idle, or per session? | Handle it firing multiple times. Emit LOC metrics on each occurrence with the delta from that diff. | Low — works correctly regardless of frequency. |
| 3 | **Plugin config schema in opencode.json**: Exact format for plugin-specific config unknown. | Consult OpenCode config docs during implementation. Fall back to env-vars-only if plugin config is complex. | Low — env vars are the primary config mechanism. |
| 4 | **Shutdown hook availability**: Unknown whether OpenCode provides a plugin shutdown hook or process exit signal. | Attempt to register for `process.on('exit')` or equivalent. If no hook exists, up to 5 seconds of metrics and 2 seconds of events may be lost. | Medium — graceful shutdown is best-effort. Document as known limitation if hook is unavailable. |
| 5 | **session.idle firing semantics**: Does `session.idle` fire once after all activity stops, or after every individual LLM response? | Assume it fires when the agent has no pending operations. If OpenCode fires it after every response, the active time algorithm must be adjusted to ignore idle events immediately followed by new activity. Validate during implementation. | Low — active time is P2 and the algorithm can be adjusted. |

---

## Evaluation Scenarios (Holdout)

> Moved to separate file: `opencode-otel-plugin-evaluation.md`
> This file must NOT be provided to the implementing agent during development.
> It contains 7 post-implementation verification scenarios (3 happy path, 2 error, 2 edge case).

---

## Assumptions

- OpenCode is running with Anthropic as the provider and Claude Opus 4.6 as the model.
- The `@opencode-ai/plugin` package types accurately reflect the runtime behavior of hooks.
- The OTEL JavaScript SDK (`@opentelemetry/*` packages) is compatible with the Bun runtime. gRPC transport may have issues (native bindings incompatibility — detected as import error); HTTP/protobuf is the reliable fallback.
- cc-top contributors are updating cc-top to accept `opencode` as a service name and handle `opencode.*` metric/event names. **This is an external dependency that MUST be completed before E2E testing can proceed.** Track via cc-top issue/PR.
- The plugin runs on macOS (matching cc-top's primary platform), though no macOS-specific APIs are used.
- `AssistantMessage.cost` is pre-computed by OpenCode/Vercel AI SDK and reflects accurate Anthropic pricing. We trust this value directly.
- `message.updated` fires at least once with a completed message (non-empty tokens, time.completed set) per LLM response.
- All metrics and events use the `opencode.*` prefix (e.g., `opencode.token.usage`, `opencode.api_request`).
- The plugin tracks one active session at a time. If `session.created` fires again, the plugin resets all state and updates to the new `Session.id`. Multiple concurrent sessions within a single plugin instance are out of scope.
- The plugin uses cumulative temporality (OTLP default for Sum instruments). cc-top's `PreviousValues` delta computation handles the conversion.
- `service.version` and `app.version` are set to the plugin's npm package version, imported from package.json at module scope. If the import fails, both default to `"unknown"`.
- OTEL SDK initialization is bounded by a 5-second timeout to prevent blocking OpenCode startup.
- `tool.execute.before` always fires before the corresponding `tool.execute.after`/`tool.execute.error` (ordered delivery). If `after` arrives without a prior `before`, the plugin emits `tool_result` with `duration_ms` omitted.
- The pending start-timestamp map does not need a size cap beyond the 10-minute time-based eviction. Agents rarely have more than 100 concurrent tool calls.
- `session.idle` fires when the agent has no pending operations (tools or LLM calls), not after every individual LLM response. This assumption should be validated during implementation.
- After gRPC initialization succeeds, the plugin stays on gRPC for the remainder of the session. Subsequent export failures are handled by the OTEL SDK's retry/backoff. No runtime protocol fallback occurs.
- Telemetry from hooks that fire during the gRPC-to-HTTP fallback transition is silently dropped. This is a short window (seconds) and consistent with the "silent failure" principle.

## Clarifications

### 2026-02-21

- Q: Should the plugin match Claude Code's OTEL metric/event names exactly? -> A: No. Use `opencode.*` prefix. cc-top contributors will update cc-top to handle any event name.
- Q: Should we detect git commits and PRs from bash tool output? -> A: No. Dropped from scope — too fragile, no clean hook available.
- Q: Should OpenCode sessions appear as "claude-code" or "opencode" in cc-top? -> A: Distinct: "opencode". cc-top contributors are separately updating cc-top to handle this.
- Q: Who handles PID correlation for OpenCode in cc-top? -> A: cc-top contributors. Plugin should emit clear resource attributes to make their job easy.
- Q: What scope for MVP? -> A: Full parity from day one (minus commit/PR counting).
- Q: How to configure the plugin? -> A: Standard OTEL env vars with opencode.json plugin config override.
- Q: Privacy controls? -> A: Respect same env vars as Claude Code: OTEL_LOG_USER_PROMPTS, OTEL_LOG_TOOL_DETAILS.
- Q: Failure mode when endpoint unreachable? -> A: Fail silently. No impact on OpenCode operation.
- Q: Should we trust AssistantMessage.cost or compute cost ourselves? -> A: Trust AssistantMessage.cost directly. No independent pricing calculation.
- Q: gRPC or HTTP default transport? -> A: Try gRPC first, fall back to HTTP/protobuf if gRPC initialization fails (Bun compatibility).
- Q: Remaining ambiguities (#2-#7)? -> A: Accept the noted assumptions and resolve during implementation.

### 2026-02-21 (Post-Review 1 Revision)

- Q: What OTLP metric temporality? -> A: Cumulative (OTLP default for Sum instruments). Do not set OTEL_EXPORTER_OTLP_METRICS_TEMPORALITY_PREFERENCE. cc-top's PreviousValues delta computation works with cumulative values.
- Q: Session ID source? -> A: Use OpenCode's `Session.id` from `session.created` event. Do not generate a plugin UUID. Emit session.count on session.created, not during plugin init.
- Q: SDK init timeout? -> A: 5-second timeout on OTEL SDK initialization. Falls back or proceeds without exporter if timeout fires.
- Q: Max tool_parameters size? -> A: Truncate to 4096 characters with `...[truncated]` suffix when OTEL_LOG_TOOL_DETAILS=1.
- Q: service.version source? -> A: Plugin's npm package version from package.json.
- Q: FileDiff with undefined/NaN? -> A: Treat as 0.
- Q: Multiple concurrent sessions? -> A: One session at a time. Update session ID on each session.created.
- Q: cc-top prefix timing? -> A: External dependency. Track via cc-top issue/PR. E2E tests blocked until cc-top updated.
- Q: permission.replied response mapping? -> A: "allow" -> "accept", "deny" -> "reject", any other value -> "unknown". Always emit the event (never silently drop for unexpected values).
- Q: Negative cost handling? -> A: Skip emission, log warning, preserve cumulative total.
- Q: Orphaned timestamp cleanup? -> A: Evict after 10 minutes (600,000ms). Sweep on each tool.execute.after/error.

### 2026-02-21 (Post-Review 2 Revision)

- Q: gRPC fallback — which failure modes trigger it? -> A: Three distinct modes: (a) Import error (Bun incompatibility) → immediate fallback. (b) 5-second timeout (hanging init) → abort and fallback. (c) Post-init export failure → stay on gRPC, SDK retry handles it.
- Q: Active time overlap handling? -> A: Compute as union of non-overlapping intervals. Merge overlapping tool+LLM intervals. Emit cumulative counter on each metric export interval.
- Q: tool_parameters truncation — bytes or characters? -> A: Characters (`string.length`). Simpler, avoids multibyte boundary issues.
- Q: model attribute — session-level vs per-event? -> A: Session-level is last-seen model (convenience for cc-top). Per-event on api_request/api_error is the specific response's model. Both are by design.
- Q: session.idle semantics? -> A: Assumed to fire when agent has no pending operations. Validate during implementation. If it fires per-response, active time algorithm needs adjustment.
- Q: prompt_length — which parts count? -> A: Sum of TextPart character lengths only. FilePart, ImagePart excluded.
- Q: tool.execute.after without prior before? -> A: Emit tool_result with duration_ms omitted (not 0).
- Q: Language detection source field? -> A: Extract from permission.pattern (string file path) or permission.metadata.path. Extension = everything after last dot.
- Q: gRPC post-init export failure? -> A: Stay on gRPC. SDK retry/backoff handles transient failures. No protocol fallback after successful init.
- Q: message.updated dedup? -> A: Track last processed message ID. Sufficient since message.updated fires sequentially.
- Q: Fallback gap telemetry? -> A: Drop silently during gRPC-to-HTTP transition. Consistent with silent failure principle.
- Q: Hook ordering guarantee? -> A: Assume ordered. If after arrives without before, emit event without duration.
- Q: Pending map size cap? -> A: No cap. 10-minute time-based eviction is sufficient. Agents rarely have >100 concurrent tools.
- Q: session.count on second session.created? -> A: Reset to 1. Full state reset means counters restart.
- Q: Error + valid tokens coexistence? -> A: Emit both api_error AND token/cost metrics. Tokens consumed regardless of error.
- Q: attempt attribute on api_error? -> A: Use attempt=0 (unknown). Plugin cannot observe retry behavior. 0 signals "unknown" rather than falsely implying first attempt.
- Q: app.version duplication? -> A: Intentional for cc-top compatibility. service.version (resource) and app.version (datapoint) both set to plugin version.
- Q: OTEL_LOG_TOOL_DETAILS scope? -> A: In OpenCode plugin, enables full tool argument serialization. Broader than Claude Code's MCP metadata usage. Documented for operator awareness.
- Q: SC-007 measurability? -> A: Replaced subjective "structurally comparable" with concrete 5-point checklist (metrics, events, attributes present, omitted attributes absent, prefix correct).
- Q: Holdout scenario visibility? -> A: Moved to separate file (opencode-otel-plugin-evaluation.md). Not included in spec given to implementing agent.

### 2026-02-21 (Post-Review 3 Revision)

- Q: Hook callback error handling (FR-023)? -> A: Each hook callback MUST be wrapped in a try/catch that logs the error and returns normally. Added BDD scenario and test.
- Q: Multi-part prompt text when OTEL_LOG_USER_PROMPTS=1? -> A: Concatenate TextPart texts with no separator. Non-text parts excluded. Added BDD scenario and dataset entry.
- Q: Prompt text size cap? -> A: Truncate prompt text to 65,536 characters with `...[truncated]` suffix when OTEL_LOG_USER_PROMPTS=1.
- Q: Gap analysis doc inconsistency? -> A: Added supersession notice to docs/05-gap-analysis.md noting the spec takes precedence.
- Q: LOC cumulative counter semantics? -> A: Plugin maintains running totals. Each session.diff adds to the cumulative total. Added BDD scenario for consecutive diffs.
- Q: Package.json version reading? -> A: Import at module scope. If import fails, version defaults to "unknown". Added BDD scenario and test.
- Q: terminal.type normalization? -> A: Lowercase the raw TERM_PROGRAM value. No other normalization. Empty string treated as unset. Added dataset.
- Q: permission.pattern as array? -> A: Extract language from first element with a file extension. If none, fall back to metadata.path.
- Q: Which tool types are "edit/write"? -> A: Case-sensitive match on permission.type: "write" or "edit". All others excluded.
- Q: Orphan cleanup threshold? -> A: Increased from 5 minutes to 10 minutes (600,000ms) to accommodate long-running bash builds.
- Q: Pre-session hook state accumulation? -> A: All hooks before session.created MUST be silently ignored. No state accumulated.
- Q: Malformed OTEL_EXPORTER_OTLP_ENDPOINT? -> A: Ignore malformed value, fall back to default, log warning.
- Q: Explicit gRPC protocol + import failure? -> A: Still fall back to HTTP. Having some telemetry is better than none.
- Q: Startup diagnostic event? -> A: Yes. Emit opencode.plugin.initialized event with exporter_type, plugin_version, endpoint after session.created.
- Q: prompt.id on non-prompt-triggered events? -> A: Include current prompt.id on all events. Represents temporal correlation.
- Q: Rapid session.diff events? -> A: Update cumulative totals on each event. Natural behavior of cumulative counters.
- Q: session.error handling? -> A: Emit opencode.session_error event with error and error_type (when available).
- Q: Message dedup simplification? -> A: Simplified from bounded set (1000 IDs) to tracking just the last processed message ID. Sufficient since message.updated fires sequentially.
- Q: Active time interval compaction? -> A: After merging, collapse fully-past intervals into cumulative seconds. Keep only recent open intervals.
- Q: Partial token object defaulting? -> A: Missing sub-fields (reasoning, cache.read, cache.write) treated as 0. Added FR-040.
- Q: test_temporality_cumulative_with_cc_top rename? -> A: Renamed to test_cumulative_emission_correctness to clarify it tests plugin behavior, not cc-top.
