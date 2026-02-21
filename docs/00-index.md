# OpenCode OTEL Metrics Plugin - Knowledge Base

## Purpose

Build an OpenTelemetry metrics plugin for [OpenCode](https://github.com/anomalyco/opencode) that exports metrics and events in the same format as Claude Code's native OTEL telemetry. This allows the existing [cc-top](../README.md) application to consume metrics from OpenCode sessions identically to how it consumes Claude Code sessions.

## Documents

| Doc | Description |
|-----|-------------|
| [01-opencode-plugin-system.md](./01-opencode-plugin-system.md) | OpenCode plugin architecture, hooks, tool registration, and loading |
| [02-claude-code-otel-reference.md](./02-claude-code-otel-reference.md) | Claude Code's native OTEL metrics and events (the target format) |
| [03-cc-top-architecture.md](./03-cc-top-architecture.md) | How cc-top consumes OTEL data - the receiver we must be compatible with |
| [04-existing-plugins-examples.md](./04-existing-plugins-examples.md) | Reference plugins and patterns to follow |
| [05-gap-analysis.md](./05-gap-analysis.md) | What OpenCode exposes vs what cc-top expects, and bridging strategy |
| [06-hook-payload-reference.md](./06-hook-payload-reference.md) | Exact TypeScript types for each OpenCode hook payload |

## Key Insight

Claude Code natively exports OTEL metrics and events. OpenCode does not. This plugin bridges that gap by hooking into OpenCode's plugin system to emit OTEL telemetry in the same schema that cc-top already understands.
