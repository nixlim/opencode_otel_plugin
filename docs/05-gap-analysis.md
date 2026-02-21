# Gap Analysis: OpenCode -> cc-top Compatibility

> **NOTE: This gap analysis is superseded by the final specification (`opencode-otel-plugin-spec.md`).** This document was an early exploration of how to bridge OpenCode telemetry to cc-top. The final spec takes precedence on all design decisions. Key changes from this analysis:
>
> - **Cost**: Trusted directly from `AssistantMessage.cost` (not independently calculated from a pricing table)
> - **Metric names**: Use `opencode.*` prefix (not `claude_code.*`)
> - **Model**: Multi-model support via `AssistantMessage.modelID` (not hardcoded to Opus 4.6)
> - **Session ID**: Uses OpenCode's `Session.id` from `session.created` event (not a plugin-generated UUID)
> - **LOC tracking**: Uses structured `session.diff` event (not tool output parsing)
> - **Commit/PR counting**: Dropped from scope (too fragile, no clean hook)

## Assumptions

- **Model:** Claude Opus 4.6 (`claude-opus-4-6`) exclusively
- **Provider:** Anthropic official API (not third-party)
- **Pricing (per million tokens):** input=$5.00, output=$25.00, cache_read=$0.50, cache_creation=$6.25
- **Token metadata:** Anthropic API returns `usage.input_tokens`, `usage.output_tokens`, `usage.cache_read_input_tokens`, `usage.cache_creation_input_tokens` on every response

This simplifies several challenges significantly - we have a single known model, known pricing, and a predictable response metadata format.

## The Problem

cc-top expects OTEL telemetry in the exact schema that Claude Code emits. OpenCode has no equivalent native telemetry. This plugin must bridge the gap.

## Signal Mapping: OpenCode Hooks -> Claude Code OTEL Schema

### Metrics

| Target Metric | OpenCode Hook Source | Mapping Strategy |
|--------------|---------------------|-----------------|
| `claude_code.session.count` | `session.created` | Emit counter increment on session creation |
| `claude_code.token.usage` | `message.updated` (parse token usage from message parts) | Extract input/output/cacheRead/cacheCreation from Anthropic `usage` object |
| `claude_code.cost.usage` | `message.updated` | Compute from token counts using fixed Opus 4.6 pricing |
| `claude_code.lines_of_code.count` | `file.edited` or `tool.execute.after` (for Edit/Write tools) | Parse diff to count additions/removals |
| `claude_code.commit.count` | `tool.execute.after` (detect git commit in Bash tool) | Detect successful git commit tool executions |
| `claude_code.pull_request.count` | `tool.execute.after` (detect PR creation) | Detect gh pr create or similar |
| `claude_code.active_time.total` | `session.created` + `session.idle` + `tool.execute.before/after` | Track time between user activity and idle |
| `claude_code.code_edit_tool.decision` | `permission.replied` or `tool.execute.after` | Map tool permission decisions |

### Events

| Target Event | OpenCode Hook Source | Mapping Strategy |
|-------------|---------------------|-----------------|
| `claude_code.user_prompt` | `chat.message` or `message.updated` (user role) | Capture user prompt text and length |
| `claude_code.api_request` | `message.updated` (assistant response complete) | Extract model, tokens, cost, duration from Anthropic response `usage` object |
| `claude_code.api_error` | `session.error` or detect error in message parts | Capture API failures with status codes |
| `claude_code.tool_result` | `tool.execute.after` | Map tool name, success, duration, parameters |
| `claude_code.tool_decision` | `permission.replied` or `permission.ask` | Map tool name, decision, source |

## Key Challenges

### 1. Token and Cost Data (SIMPLIFIED)

**Claude Code:** Has direct access to Anthropic API response metadata.
**OpenCode with Anthropic API:** The Vercel AI SDK (used internally by OpenCode) wraps the Anthropic API. The `message.updated` hook should expose token usage from the Anthropic `usage` object.

**Strategy:** Parse `message.updated` events for token metadata from the Anthropic response. The exact shape depends on how OpenCode/Vercel AI SDK surfaces provider usage data in message parts. The Anthropic API response includes:
```json
{
  "usage": {
    "input_tokens": 1234,
    "output_tokens": 567,
    "cache_read_input_tokens": 890,
    "cache_creation_input_tokens": 0
  }
}
```

### 2. Cost Calculation (SIMPLIFIED)

Since we're exclusively using Opus 4.6, cost is deterministic:

```typescript
const OPUS_PRICING = {
  input: 5.00 / 1_000_000,        // $5.00 per million
  output: 25.00 / 1_000_000,      // $25.00 per million
  cacheRead: 0.50 / 1_000_000,    // $0.50 per million
  cacheCreation: 6.25 / 1_000_000 // $6.25 per million
}

function calculateCost(usage: TokenUsage): number {
  return (usage.input_tokens * OPUS_PRICING.input)
       + (usage.output_tokens * OPUS_PRICING.output)
       + (usage.cache_read_input_tokens * OPUS_PRICING.cacheRead)
       + (usage.cache_creation_input_tokens * OPUS_PRICING.cacheCreation)
}
```

No pricing table maintenance needed. Model attribute is always `claude-opus-4-6`.

### 3. Session ID

**Claude Code:** Generates a `session.id` attribute on all telemetry.
**OpenCode:** Has `project.id` via the plugin context. May need to generate our own session ID per plugin lifecycle.

**Strategy:** Generate a UUID on plugin initialization. Use this as `session.id` for all emitted telemetry.

### 4. Resource Attributes

**Claude Code:** Emits `service.name: claude-code`.
**cc-top:** Extracts `service.name` from resource attributes.

**Decision:** Emit `service.name: opencode` to distinguish the source. cc-top may need a minor update to accept both, or we make this configurable.

### 5. Lines of Code Tracking

**Claude Code:** Internally tracks LOC changes.
**OpenCode:** `file.edited` hook fires but may not include diff details. `tool.execute.after` for Edit/Write tools may have more info.

**Strategy:** Parse tool results from Edit/Write tools to extract LOC changes.

### 6. Active Time Tracking

**Claude Code:** Has native active time tracking (keyboard vs CLI).
**OpenCode:** Need to infer from hook timing (session.created -> tool activity -> session.idle).

**Strategy:** Track timestamps at `tool.execute.before` and `tool.execute.after`, compute active time intervals.

## OTEL SDK in Bun Runtime

The OTEL JS SDK works in Bun. Key packages needed:

```json
{
  "@opentelemetry/api": "^1.9",
  "@opentelemetry/sdk-node": "~0.200",
  "@opentelemetry/sdk-metrics": "~1.25",
  "@opentelemetry/sdk-logs": "~0.200",
  "@opentelemetry/exporter-metrics-otlp-grpc": "~0.200",
  "@opentelemetry/exporter-logs-otlp-grpc": "~0.200",
  "@opentelemetry/resources": "^1.25",
  "@opentelemetry/semantic-conventions": "^1.25"
}
```

## Compatibility Requirements for cc-top

For cc-top to consume our telemetry without modification:

1. **Metric names** must match exactly (e.g., `claude_code.token.usage`)
2. **Attribute keys** must match exactly (e.g., `session.id`, `type`, `model`)
3. **OTLP type** must be Sum (counter) or Gauge - no histograms
4. **Events** must be OTLP Log Records with matching event names
5. **Resource attributes** must include `service.name`, `service.version`, `os.type`, `os.version`, `host.arch`
6. **Protocol** must be gRPC or HTTP protobuf (both supported by cc-top)

## Minimal Viable Plugin (MVP) Scope

For the first version, focus on:

1. **Session count** - Easy, just hook `session.created`
2. **Token usage** - Core value, hook `message.updated`
3. **Cost usage** - Derived from tokens, high value
4. **Tool results** (events) - Hook `tool.execute.after`
5. **User prompts** (events) - Hook `chat.message`
6. **API requests** (events) - Hook `message.updated` (assistant responses)

Defer to v2:
- Lines of code tracking (requires diff parsing)
- Commit/PR counting (requires tool output parsing)
- Active time tracking (requires precise timing logic)
- Code edit tool decisions (requires permission hook integration)
