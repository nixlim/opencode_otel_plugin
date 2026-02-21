# cc-top OTEL Architecture

> Source: /Users/nixlim/Sync/PROJECTS/foundry_zero/cc-top/

cc-top is the Go application that consumes OTEL metrics from Claude Code. Our OpenCode plugin must emit telemetry that cc-top can consume without modification.

## Connection Protocol

cc-top acts as a lightweight OTLP collector implementing both gRPC and HTTP receivers.

### gRPC Receiver (primary)

- **Port:** 4317 (configurable)
- **Bind:** 127.0.0.1 (localhost only)
- Implements `MetricsServiceServer` and `LogsServiceServer` from OTLP protobuf
- Uses raw `go.opentelemetry.io/proto/otlp` v1.9.0 (not the full OTEL Collector SDK)

### HTTP Receiver (secondary)

- **Port:** 4318 (configurable)
- **Endpoints:** `POST /v1/logs` and `POST /v1/metrics`
- Supports `application/x-protobuf` and `application/json` content types

### Claude Code Environment Variables (set by cc-top --setup)

```bash
CLAUDE_CODE_ENABLE_TELEMETRY=1
OTEL_METRICS_EXPORTER=otlp
OTEL_LOGS_EXPORTER=otlp
OTEL_EXPORTER_OTLP_PROTOCOL=grpc
OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4317
OTEL_METRIC_EXPORT_INTERVAL=5000
OTEL_LOGS_EXPORT_INTERVAL=2000
OTEL_LOG_USER_PROMPTS=1
OTEL_LOG_TOOL_DETAILS=1
```

## Metrics cc-top Consumes (8 metrics)

cc-top **only processes `Sum` and `Gauge` OTLP types**. Histograms, summaries, and exponential histograms are skipped.

| Metric Name | OTLP Type | Unit | Key Attributes | cc-top Usage |
|-------------|-----------|------|----------------|-------------|
| `claude_code.session.count` | Counter (Sum) | count | standard | Session creation trigger |
| `claude_code.token.usage` | Counter (Sum) | tokens | `type`, `model` | Token velocity, cache efficiency, breakdown |
| `claude_code.cost.usage` | Counter (Sum) | USD | `model` | Burn rate, cost alerts, projections |
| `claude_code.lines_of_code.count` | Counter (Sum) | count | `type` | Dashboard stats |
| `claude_code.commit.count` | Counter (Sum) | count | standard | Dashboard stats |
| `claude_code.pull_request.count` | Counter (Sum) | count | standard | Dashboard stats |
| `claude_code.active_time.total` | Counter (Sum) | seconds | standard | Active time tracking |
| `claude_code.code_edit_tool.decision` | Counter (Sum) | count | `tool`, `decision`, `language` | Tool acceptance rates |

### Counter Delta Handling

Claude Code emits **cumulative counters**. cc-top computes deltas using a `PreviousValues` map keyed by `MetricKey(name, attributes)`. If a new value is less than previous (counter reset), the full new value is treated as the delta.

**Source:** `cc-top/internal/state/store.go:125-146`

## Events cc-top Consumes (5 event types, via OTLP Log Records)

| Event Name | Key Attributes | cc-top Usage |
|-----------|----------------|-------------|
| `claude_code.user_prompt` | `prompt_length`, `prompt` | Event stream, stale session detection |
| `claude_code.tool_result` | `tool_name`, `success`, `duration_ms`, `error`, `decision`, `source`, `tool_parameters` | Event stream, tool stats, loop detection, MCP tracking |
| `claude_code.api_request` | `model`, `cost_usd`, `duration_ms`, `input_tokens`, `output_tokens`, `cache_read_tokens`, `cache_creation_tokens` | Model breakdown, API latency (P50/P95/P99), error rate |
| `claude_code.api_error` | `model`, `error`, `status_code`, `duration_ms`, `attempt` | Error storm alerts, error categorization, retry rate |
| `claude_code.tool_decision` | `tool_name`, `decision`, `source` | High rejection rate alerts |

## Standard Attributes cc-top Extracts

From every metric and event:
- `session.id` - **Primary key** for all session-based data organization
- `organization.id` - Org UUID
- `user.account_uuid` - Account UUID
- `terminal.type` - Terminal type
- `model` - Model name (stored on SessionData)
- `speed` - Fast mode indicator

## Resource Attributes cc-top Extracts

From `extractResourceMetadata()`:
- `service.name` (expects `claude-code`)
- `service.version`
- `os.type`
- `os.version`
- `host.arch`

**Source:** `cc-top/internal/receiver/receiver.go:138-156`

## Data Flow

```
Claude Code / OpenCode Plugin
    |
    | OTLP gRPC (port 4317) or HTTP (port 4318)
    v
[OTLP Receiver] receiver/grpc.go, receiver/http.go
    |
    | extractMetrics() / processLogExport()
    | Parses session.id, resource metadata
    v
[State Store] state/store.go
    |
    +---> [SQLiteStore] - async batched writes (50 ops or 100ms flush)
    +---> [Correlator] - PID-to-session.id mapping (macOS libproc)
    +---> [Event Buffer] - ring buffer for TUI display
    +---> [Burn Rate Calculator] - rolling 5-min window, hourly/daily projections
    +---> [Alert Engine] - 8 rules evaluated every 1s
    +---> [Stats Calculator] - dashboard aggregations
    v
[TUI] Bubble Tea + Lipgloss
```

## Alert Rules (context for what metrics matter)

| Alert | Trigger | Key Metric/Event |
|-------|---------|-----------------|
| CostSurge | Hourly rate > $2/hr | `cost.usage` |
| RunawayTokens | Token velocity threshold sustained | `token.usage` |
| LoopDetector | Same bash command fails N times | `tool_result` events |
| ErrorStorm | N+ API errors in 1 minute | `api_error` events |
| StaleSession | Active N hours without user prompts | `user_prompt` events |
| ContextPressure | Input tokens near model limit | `api_request` events |
| HighRejection | Tool rejection rate > threshold | `tool_decision` events |
| SessionCost | Session total > threshold | `cost.usage` |

## Configuration

```toml
# ~/.config/cc-top/config.toml
[receiver]
grpc_port = 4317
http_port = 4318
bind = "127.0.0.1"

[storage]
db_path = "~/.local/share/cc-top/cc-top.db"
retention_days = 7
summary_retention_days = 90
```
