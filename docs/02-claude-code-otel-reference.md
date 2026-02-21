# Claude Code OTEL Reference

> Source: https://docs.anthropic.com/en/docs/claude-code/monitoring (Anthropic official docs)

This document defines the **target format** our OpenCode plugin must emit. cc-top already consumes this format from Claude Code. Our plugin must produce identical metric names, attribute keys, and event structures.

## Enabling OTEL in Claude Code

### Master Switch

```bash
export CLAUDE_CODE_ENABLE_TELEMETRY=1
```

### Exporter Configuration

```bash
export OTEL_METRICS_EXPORTER=otlp          # Options: otlp, prometheus, console
export OTEL_LOGS_EXPORTER=otlp             # Options: otlp, console
export OTEL_EXPORTER_OTLP_PROTOCOL=grpc    # Options: grpc, http/json, http/protobuf
export OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4317
```

### Export Intervals

```bash
export OTEL_METRIC_EXPORT_INTERVAL=60000   # Default: 60s
export OTEL_LOGS_EXPORT_INTERVAL=5000      # Default: 5s
```

### Temporality

```bash
export OTEL_EXPORTER_OTLP_METRICS_TEMPORALITY_PREFERENCE=delta  # Default: delta
```

## Metrics (8 total)

All metrics are **counters** (cumulative Sum type in OTLP).

| Metric Name | Unit | Key Attributes | Description |
|-------------|------|----------------|-------------|
| `claude_code.session.count` | count | standard | Sessions started |
| `claude_code.token.usage` | tokens | `type` (input/output/cacheRead/cacheCreation), `model` | Token consumption |
| `claude_code.cost.usage` | USD | `model` | Session cost |
| `claude_code.lines_of_code.count` | count | `type` (added/removed) | Lines of code changed |
| `claude_code.commit.count` | count | standard | Git commits |
| `claude_code.pull_request.count` | count | standard | Pull requests |
| `claude_code.active_time.total` | seconds | standard | Active usage time |
| `claude_code.code_edit_tool.decision` | count | `tool` (Edit/Write/NotebookEdit), `decision` (accept/reject), `language` | Tool permission decisions |

## Events (5 types, via OTLP Logs)

All events include a `prompt.id` (UUID v4) correlating events from a single user prompt.

### claude_code.user_prompt

When: User submits a prompt.

| Attribute | Description |
|-----------|-------------|
| `prompt_length` | Character count |
| `prompt` | Actual text (only if `OTEL_LOG_USER_PROMPTS=1`) |

### claude_code.api_request

When: Each API request to the LLM.

| Attribute | Description |
|-----------|-------------|
| `model` | Model name (e.g., "claude-sonnet-4-6") |
| `cost_usd` | Cost of this request |
| `duration_ms` | Request duration |
| `input_tokens` | Input token count |
| `output_tokens` | Output token count |
| `cache_read_tokens` | Cache read tokens |
| `cache_creation_tokens` | Cache creation tokens |
| `speed` | "fast" or "normal" |

### claude_code.api_error

When: API request fails.

| Attribute | Description |
|-----------|-------------|
| `model` | Model name |
| `error` | Error message |
| `status_code` | HTTP status code |
| `duration_ms` | Request duration |
| `attempt` | Retry attempt number |
| `speed` | "fast" or "normal" |

### claude_code.tool_result

When: Tool finishes execution.

| Attribute | Description |
|-----------|-------------|
| `tool_name` | Name of the tool |
| `success` | Boolean |
| `duration_ms` | Execution duration |
| `error` | Error message (if failed) |
| `decision` | accept/reject |
| `source` | Decision source |
| `tool_parameters` | JSON of tool params |

For Bash tools, `tool_parameters` includes: `bash_command`, `full_command`, `timeout`, `description`, `dangerouslyDisableSandbox`, `git_commit_id`.

For MCP tools (when `OTEL_LOG_TOOL_DETAILS=1`): includes `mcp_server_name`, `mcp_tool_name`.

### claude_code.tool_decision

When: Tool permission decision made.

| Attribute | Description |
|-----------|-------------|
| `tool_name` | Name of the tool |
| `decision` | "accept" or "reject" |
| `source` | Decision source |

## Standard Attributes (on ALL metrics and events)

| Attribute | Description | Control |
|-----------|-------------|---------|
| `session.id` | Unique session identifier | `OTEL_METRICS_INCLUDE_SESSION_ID` (default: true) |
| `organization.id` | Organization UUID | Always when available |
| `user.account_uuid` | Account UUID | `OTEL_METRICS_INCLUDE_ACCOUNT_UUID` (default: true) |
| `user.id` | Anonymous device/installation ID | Always |
| `terminal.type` | Terminal type (iTerm, vscode, cursor, tmux) | Always when detected |
| `app.version` | Claude Code version | `OTEL_METRICS_INCLUDE_VERSION` (default: false) |

## Resource Attributes

| Attribute | Example Value |
|-----------|---------------|
| `service.name` | `claude-code` |
| `service.version` | Claude Code version |
| `os.type` | `darwin`, `linux`, `windows` |
| `os.version` | OS version string |
| `host.arch` | `amd64`, `arm64` |

**Meter name:** `com.anthropic.claude_code`

## Privacy Controls

| Variable | Description | Default |
|----------|-------------|---------|
| `OTEL_LOG_USER_PROMPTS` | Log actual prompt content | Disabled (only `prompt_length`) |
| `OTEL_LOG_TOOL_DETAILS` | Log MCP server/tool names | Disabled |

## What is NOT Supported

- **OTEL Traces/Spans**: Claude Code does not export traces. Only metrics and logs/events.
- `OTEL_TRACES_EXPORTER` is not recognized.
