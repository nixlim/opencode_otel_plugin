# OpenCode Hook Payload Reference

> Source: @opencode-ai/plugin types, OpenCode SDK types.gen.ts, community plugins

This document captures the exact data available from each OpenCode plugin hook, which determines our mapping strategy for OTEL telemetry.

## Hook Types

OpenCode has two hook mechanisms:
1. **Direct hooks** — synchronous callbacks with mutable input/output (e.g., `tool.execute.before/after`, `chat.message`, `permission.ask`)
2. **Event hooks** — async notifications via the `event` callback (e.g., `message.updated`, `session.created`, `file.edited`, `session.diff`)

Event hooks are accessed via:
```typescript
event: async ({ event }) => {
  if (event.type === "message.updated") {
    // handle
  }
}
```

## Critical Hooks for OTEL Plugin

### message.updated (Event) — TOKEN USAGE + COST

The **primary source** for token usage, cost, model, and timing data.

```typescript
// Event wrapper
type EventMessageUpdated = {
  type: "message.updated"
  properties: { info: Message }  // Message = UserMessage | AssistantMessage
}

// AssistantMessage — where the gold is
type AssistantMessage = {
  id: string
  sessionID: string
  role: "assistant"
  time: { created: number; completed?: number }
  error?: ProviderAuthError | UnknownError | MessageOutputLengthError |
          MessageAbortedError | ApiError
  parentID: string
  modelID: string          // e.g., "claude-opus-4-6"
  providerID: string       // e.g., "anthropic"
  mode: string
  path: { cwd: string; root: string }
  cost: number             // Pre-computed cost
  tokens: {
    input: number
    output: number
    reasoning: number
    cache: { read: number; write: number }
  }
  finish?: string
}

// UserMessage — for prompts
type UserMessage = {
  id: string
  sessionID: string
  role: "user"
  time: { created: number }
  summary?: { title?: string; body?: string; diffs: Array<FileDiff> }
  agent: string
  model: { providerID: string; modelID: string }
}
```

**Mapping to Claude Code OTEL:**
- `tokens.input` -> `claude_code.token.usage` with `type=input`
- `tokens.output` -> `claude_code.token.usage` with `type=output`
- `tokens.cache.read` -> `claude_code.token.usage` with `type=cacheRead`
- `tokens.cache.write` -> `claude_code.token.usage` with `type=cacheCreation`
- `cost` -> `claude_code.cost.usage`
- `modelID` -> `model` attribute
- `time.created` / `time.completed` -> `duration_ms` for api_request events

### session.created (Event) — SESSION COUNT

```typescript
type EventSessionCreated = {
  type: "session.created"
  properties: { info: Session }
}

type Session = {
  id: string
  projectID: string
  directory: string
  parentID?: string
  title: string
  version: string
  time: { created: number; updated: number }
  summary?: {
    additions: number
    deletions: number
    files: number
    diffs?: Array<FileDiff>
  }
}
```

**Mapping:** Emit `claude_code.session.count` increment. Use `session.id` as the `session.id` attribute.

### session.diff (Event) — LINES OF CODE

```typescript
type EventSessionDiff = {
  type: "session.diff"
  properties: {
    sessionID: string
    diff: Array<FileDiff>
  }
}

type FileDiff = {
  file: string
  before: string
  after: string
  additions: number    // Direct LOC additions count
  deletions: number    // Direct LOC deletions count
}
```

**Mapping:** Sum `additions` and `deletions` across FileDiff array -> `claude_code.lines_of_code.count` with `type=added` and `type=removed`.

### tool.execute.before (Direct Hook) — TIMING START

```typescript
"tool.execute.before": async (
  input: { tool: string; sessionID: string; callID: string },
  output: { args: any }  // Mutable — DO NOT modify (passive observer)
) => Promise<void>
```

Record `Date.now()` keyed by `callID` for duration calculation.

### tool.execute.after (Direct Hook) — TOOL RESULTS

```typescript
"tool.execute.after": async (
  input: { tool: string; sessionID: string; callID: string; args: any },
  output: { title: string; output: string; metadata: any }  // Mutable — DO NOT modify
) => Promise<void>
```

**Mapping to `claude_code.tool_result` event:**
- `input.tool` -> `tool_name`
- `input.args` -> `tool_parameters` (JSON stringify)
- `output.output` -> result content
- Duration: `Date.now() - startTime[callID]` -> `duration_ms`
- Success: implied by hook firing (vs `tool.execute.error`)

### tool.execute.error (Direct Hook) — TOOL FAILURES

```typescript
"tool.execute.error"?: async (
  input: { tool: string; sessionID: string; callID: string; args: any },
  output: { error: Error; result?: { title: string; output: string; metadata: any } }
) => Promise<void>
```

**Mapping:** Same as `tool_result` but with `success=false` and `error=output.error.message`.

### chat.message (Direct Hook) — USER PROMPTS

```typescript
"chat.message": async (
  input: {
    sessionID: string
    agent?: string
    model?: { providerID: string; modelID: string }
    messageID?: string
  },
  output: {
    message: UserMessage
    parts: Part[]  // TextPart, FilePart, etc.
  }
) => Promise<void>
```

**Mapping to `claude_code.user_prompt` event:**
- Extract text content from `output.parts` where part type is text
- `prompt_length` from text length
- `prompt` from text content (only if `OTEL_LOG_USER_PROMPTS=1`)

### permission.ask (Direct Hook) — TOOL DECISIONS

```typescript
"permission.ask": async (
  input: Permission,
  output: { status: "ask" | "deny" | "allow" }
) => Promise<void>

type Permission = {
  id: string
  type: string        // "read_file", "write", "bash", etc.
  pattern?: string | Array<string>
  sessionID: string
  messageID: string
  callID?: string
  title: string
  metadata: { [key: string]: unknown }
  time: { created: number }
}
```

### permission.replied (Event) — DECISION OUTCOME

```typescript
type EventPermissionReplied = {
  type: "permission.replied"
  properties: {
    sessionID: string
    permissionID: string
    response: string
  }
}
```

**Mapping to `claude_code.tool_decision` event:**
- Correlate `permission.ask` (records permission ID + tool type) with `permission.replied` (records decision)
- Map to `tool_name`, `decision` (accept/reject), `source`

### session.idle (Event) — ACTIVE TIME

```typescript
type EventSessionIdle = {
  type: "session.idle"
  properties: { info: Session }  // Same Session type as session.created
}
```

Used with `session.created` and tool execution timestamps to compute `claude_code.active_time.total`.

## Hooks NOT Useful for OTEL

| Hook | Why Not |
|------|---------|
| `file.edited` | Only provides file path, no diff data. Use `session.diff` instead. |
| `command.executed` | Fires for OpenCode slash commands, NOT for shell/git commands. |
| `shell.env` | For injecting env vars, not observation. |
| `config` | For extending config, not observation. |

## Detecting Git Commits and PRs

Git operations are executed via the `bash` tool. Detection strategy:

**In `tool.execute.after` where `input.tool === "bash"`:**
- **Commits:** Check `input.args` for `git commit` pattern. Confirm success from `output.output`.
- **PRs:** Check `input.args` for `gh pr create` or `git push` patterns. Parse output for PR URL.

This is heuristic-based but covers the standard patterns that AI agents use.

## Summary: Complete Data Availability

| OTEL Target | Data Source | Availability |
|-------------|-----------|-------------|
| Session count | `session.created` event | Direct |
| Token usage (input/output/cache) | `message.updated` -> `AssistantMessage.tokens` | Direct |
| Cost | `message.updated` -> `AssistantMessage.cost` | Direct |
| Lines of code | `session.diff` event -> `FileDiff.additions/deletions` | Direct |
| Commit count | `tool.execute.after` (bash tool, parse args) | Heuristic |
| PR count | `tool.execute.after` (bash tool, parse args) | Heuristic |
| Active time | `session.created` + `tool.execute.*` + `session.idle` timing | Computed |
| Code edit decisions | `permission.ask` + `permission.replied` | Direct |
| User prompts | `chat.message` hook | Direct |
| API requests | `message.updated` -> `AssistantMessage` (tokens, cost, model, timing) | Direct |
| API errors | `message.updated` -> `AssistantMessage.error` | Direct |
| Tool results | `tool.execute.after` / `tool.execute.error` | Direct |
| Tool decisions | `permission.ask` + `permission.replied` | Direct |
