# Existing Plugin Examples

Reference plugins and patterns relevant to building an OTEL metrics plugin for OpenCode.

## Most Relevant: opencode-helicone-session

**URL:** https://github.com/H2Shami/opencode-helicone-session

The closest existing plugin to our OTEL use case. It injects Helicone observability headers into LLM requests for session grouping.

**Pattern:** Intercepts outgoing LLM requests to add observability metadata - exactly the hook pattern we need for metrics collection.

## Well-Structured npm Plugin: opencode-skillful

**URL:** https://github.com/zenobi-us/opencode-skillful

Good reference for:
- Proper npm package structure for OpenCode plugins
- Build and release automation
- TypeScript types and configuration

## Large Plugin Reference: oh-my-opencode

**URL:** https://github.com/code-yeongyu/oh-my-opencode

Shows patterns for:
- Multiple tools in a single plugin
- Background agent integration
- LSP/AST integration
- Complex state management

## Plugin Template

**URL:** https://github.com/zenobi-us (plugin template repo)

CI/CD setup, release automation, npm publishing template.

## Observability-Adjacent Plugins

| Plugin | Author | Description |
|--------|--------|-------------|
| Tokenscope | ramtinJ95 | Token usage monitoring and optimization |
| opencode-mystatus | vbgate | AI subscription quota checking |
| Context Analysis | IgorWarzocha | Detailed token usage analysis |
| opencode-quota | slkiser | Quota tracking via toasts/commands |

**Source:** https://github.com/awesome-opencode/awesome-opencode

## Unmerged OTEL PR (PR #10652)

An unmerged community PR that attempted to add OTEL to OpenCode core. Useful as a reference for:

- OTEL SDK patterns that work in Bun runtime
- Span attribute naming conventions with `opencode.*` prefix
- `BatchSpanProcessor` and `OTLPTraceExporter` integration
- Config schema with Zod validation

Files in the PR:
- `telemetry/config.ts` - Zod-validated config schema
- `telemetry/provider.ts` - NodeSDK initialization
- `telemetry/loc.ts` - Lines-of-code tracking spans
- `telemetry/index.ts` - Barrel export

Key attributes from the PR:
```
opencode.session.id
opencode.tool.name
opencode.file.path
opencode.loc.additions
opencode.loc.deletions
opencode.loc.net_change
```

**Note:** This PR only covers traces (spans), not metrics or log events. Our plugin needs to emit metrics and events per the Claude Code schema.

## Plugin Development Resources

| Resource | URL |
|----------|-----|
| Official Plugin Docs | https://opencode.ai/docs/plugins/ |
| Plugin Types Package | npm: `@opencode-ai/plugin` |
| Comprehensive Guide | https://gist.github.com/johnlindquist/0adf1032b4e84942f3e1050aba3c5e4a |
| Dev Guide | https://gist.github.com/rstacruz/946d02757525c9a0f49b25e316fbe715 |
| SDK Docs | https://opencode.ai/docs/sdk/ |
| Config Docs | https://opencode.ai/docs/config/ |
