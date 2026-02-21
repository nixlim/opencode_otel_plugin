# OpenCode Plugin System

> Source: https://opencode.ai/docs/plugins/ and https://github.com/anomalyco/opencode

## Overview

OpenCode is an open-source AI coding agent for the terminal (100k+ GitHub stars). It is built in **TypeScript on Bun** (not Go). It has a mature plugin system based on JavaScript/TypeScript modules.

## Plugin Loading

Plugins are loaded from two sources:

### Local File Plugins (auto-loaded at startup)

- **Project-level:** `.opencode/plugins/` (or `.opencode/plugin/`)
- **Global:** `~/.config/opencode/plugins/` (or `~/.config/opencode/plugin/`)

All `.ts` files in plugin directories are loaded as plugins. Utility modules must go in `.opencode/lib/` to avoid being treated as plugins.

### npm Package Plugins (configured in opencode.json)

```json
{
  "plugin": ["opencode-otel-metrics", "@my-org/custom-plugin"]
}
```

npm plugins are installed automatically via Bun at startup, cached in `~/.cache/opencode/node_modules/`.

**Load order:** Global config -> Project config -> Global plugin dir -> Project plugin dir

## Plugin Function Signature

```typescript
import type { Plugin } from "@opencode-ai/plugin"

export const MyPlugin: Plugin = async ({ client, project, $, directory, worktree }) => {
  return {
    // Hook implementations
  }
}
```

### Context Properties

| Property | Type | Description |
|----------|------|-------------|
| `client` | SDK Client | API client talking to OpenCode server (localhost:4096) |
| `project` | Project | Has `id`, `worktree`, `vcs` properties |
| `directory` | string | Current working directory |
| `worktree` | string | Git worktree path |
| `$` | Shell | Bun's shell API for running commands |

## Available Hooks (25+)

### Tool Execution Hooks (critical for metrics)

- **`tool.execute.before`** - Intercept/modify tool args before execution; throw to block
- **`tool.execute.after`** - Process tool results after execution

### Session Events

- `session.created` - New session started
- `session.updated` - Session state changed
- `session.deleted` - Session removed
- `session.idle` - Agent finished responding
- `session.error` - Session error occurred
- `session.compacted` - Context compaction happened

### Message Events

- `message.updated` - Message content changed (includes token usage in parts)
- `message.removed` - Message deleted

### File Events

- `file.edited` - File was modified
- `file.watcher.updated` - File watcher detected changes

### Permission Events

- `permission.updated` - Permission state changed
- `permission.replied` - User replied to permission request
- `permission.ask` - Auto-allow/deny permissions (can intercept)

### Configuration/System Hooks

- `shell.env` - Inject environment variables
- `config` - Extend configuration
- `stop` - Intercept agent stop attempts
- `server.connected` - Server connection established

### Chat Hooks

- `chat.message` - Intercept chat messages
- `chat.params` - Modify LLM parameters (temperature, model, etc.)

### Experimental Hooks

- `experimental.chat.system.transform` - Modify system prompts
- `experimental.session.compacting` - Customize compaction context

### Other Events

- `command.executed` - CLI command ran
- `tui.prompt.append` - TUI prompt text appended
- `tui.command.execute` - TUI command executed
- `installation.updated` - Installation state changed
- `lsp.updated` - LSP server updated
- `lsp.diagnostics` - LSP diagnostics received

## Custom Tool Registration

```typescript
import { tool } from "@opencode-ai/plugin"

export const MyToolPlugin: Plugin = async (ctx) => {
  return {
    tool: {
      myTool: tool({
        description: "Tool description",
        args: {
          input: tool.schema.string().describe("input description"),
          count: tool.schema.number().optional(),
        },
        async execute(args, toolContext) {
          // toolContext: { sessionID, messageID, agent, abort }
          return "result string"
        }
      })
    }
  }
}
```

Plugin tools with the same name as built-in tools take precedence.

## Authentication Provider Registration

Plugins can register custom auth providers:

```typescript
auth: {
  provider: 'service-name',
  loader: async (auth, provider) => ({ /* config */ }),
  methods: [{
    type: 'oauth' | 'api',
    label: 'Display label',
    authorize: async () => ({ url, instructions, method, callback })
  }]
}
```

## Key NPM Packages

| Package | Purpose |
|---------|---------|
| `@opencode-ai/plugin` | TypeScript types for plugin development |
| `@opencode-ai/sdk` | REST API client for OpenCode server |

## Current OTEL State in OpenCode

OpenCode has **experimental, incomplete** OTEL support in core:

- Config: `{ "experimental": { "openTelemetry": true } }` in `opencode.json`
- Environment: `OTEL_EXPORTER_OTLP_ENDPOINT`, `OTEL_SERVICE_NAME`
- Reality: Leverages Vercel AI SDK's built-in OTEL, emitting only 3 span types: `ai.streamText`, `ai.toolCall`, `ai.streamText.doStream`
- **Known broken**: Issue #13438 reports traces don't transmit despite correct config
- **No metrics support**: Only traces (spans), and those don't work reliably

This is why a plugin approach is needed - the built-in OTEL is traces-only, incomplete, and unreliable.

### Relevant Issues & PRs

| Reference | Status | Description |
|-----------|--------|-------------|
| [Issue #12142](https://github.com/anomalyco/opencode/issues/12142) | Open | Feature request for native OTEL trace export |
| [Issue #13438](https://github.com/anomalyco/opencode/issues/13438) | Open | OTEL traces don't transmit |
| [PR #10652](https://github.com/anomalyco/opencode/pull/10652) | Open (not merged) | Community OTEL integration attempt |
