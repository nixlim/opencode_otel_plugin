# Evaluation Scenarios (Holdout)

**Spec**: opencode-otel-plugin-spec.md
**Purpose**: Post-implementation verification only. NOT for use during development.

> **CRITICAL**: These scenarios must NOT be visible to the implementing agent during development.
> They must NOT be referenced in the TDD plan or traceability matrix.
> They are designed for external evaluators to verify the implementation after development is complete.

---

### Scenario: Fresh plugin installation produces cc-top session
- **Setup**: Clean OpenCode installation, cc-top running, plugin installed via `.opencode/plugins/`
- **Action**: Start OpenCode, send one simple prompt ("Hello"), wait 10 seconds
- **Expected outcome**: cc-top shows a new session with service.name "opencode", non-zero token counts, and at least one api_request event
- **Category**: Happy Path

### Scenario: Multi-turn conversation accumulates metrics correctly
- **Setup**: Plugin loaded, cc-top running
- **Action**: Have a 5-turn conversation in OpenCode (ask a question, get a response, ask follow-up, etc.)
- **Expected outcome**: Token counts in cc-top increase with each turn. Cost is non-zero and increasing. At least 5 api_request events visible. Cumulative totals are consistent (never decrease).
- **Category**: Happy Path

### Scenario: Tool-heavy session shows tool events
- **Setup**: Plugin loaded, cc-top running
- **Action**: Ask OpenCode to create a new file, read an existing file, and run a shell command
- **Expected outcome**: cc-top event stream shows at least 3 tool_result events with distinct tool_name values (write, read, bash). Each has a non-negative duration_ms.
- **Category**: Happy Path

### Scenario: Plugin does not slow down OpenCode
- **Setup**: Time OpenCode startup without plugin, then with plugin
- **Action**: Start OpenCode 3 times each way, measure time to first prompt
- **Expected outcome**: Average startup with plugin is within 500ms of without
- **Category**: Edge Case

### Scenario: cc-top survives OpenCode crash
- **Setup**: Plugin loaded, cc-top running, active session
- **Action**: Force-kill the OpenCode process mid-conversation
- **Expected outcome**: cc-top continues running. The session shows last-known data. No cc-top crash or hang.
- **Category**: Error

### Scenario: Plugin works after OTLP endpoint restart
- **Setup**: Plugin loaded, cc-top running
- **Action**: Stop cc-top, send 3 prompts in OpenCode, restart cc-top, send 1 more prompt
- **Expected outcome**: After restart, cc-top shows a session with data from the 4th prompt onward. The 3 prompts during downtime are lost (not queued).
- **Category**: Error

### Scenario: Privacy controls actually prevent data leakage
- **Setup**: Plugin loaded, OTEL_LOG_USER_PROMPTS unset, OTEL_LOG_TOOL_DETAILS unset
- **Action**: Send a prompt containing sensitive text. Trigger a tool with sensitive args.
- **Expected outcome**: Inspect raw OTLP data at the receiver. No prompt text or tool parameter values appear anywhere in the telemetry. Only prompt_length is present.
- **Category**: Edge Case
