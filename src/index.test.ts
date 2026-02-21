import { describe, expect, test, beforeAll, mock } from "bun:test";
import {
  isSessionActive,
  getSessionId,
  _resetForTest as resetSession,
} from "./session";
import { _resetForTest as resetAttributes } from "./attributes";
import { _resetForTest as resetTools } from "./events/tools";
import { _resetForTest as resetPermissions } from "./events/permissions";
import { _resetForTest as resetTokens } from "./metrics/tokens";
import { _resetForTest as resetLoc } from "./metrics/loc";
import { _resetForTest as resetEdits } from "./metrics/edits";
import { resetIntervals } from "./metrics/active-time";
import { _resetForTest as resetApi } from "./events/api";
import { _resetForTest as resetSessionError } from "./events/session-error";

// Force HTTP protocol to avoid gRPC timeout in tests
process.env.OTEL_EXPORTER_OTLP_PROTOCOL = "http";
process.env.OTEL_EXPORTER_OTLP_ENDPOINT = "http://localhost:19999";

import { OtelMetricsPlugin } from "./index";

function resetAllModules() {
  resetSession();
  resetAttributes();
  resetTools();
  resetPermissions();
  resetTokens();
  resetLoc();
  resetEdits();
  resetIntervals();
  resetApi();
  resetSessionError();
}

function makeSessionCreatedEvent(id: string = "test-session-123") {
  return {
    event: {
      type: "session.created" as const,
      properties: {
        info: {
          id,
          projectID: "proj-1",
          directory: "/tmp",
          title: "Test Session",
          version: "1.0.0",
          time: { created: Date.now(), updated: Date.now() },
        },
      },
    },
  };
}

function makeAssistantMessage(overrides?: Record<string, any>) {
  return {
    event: {
      type: "message.updated" as const,
      properties: {
        info: {
          id: "msg-1",
          sessionID: "test-session-123",
          role: "assistant" as const,
          modelID: "claude-opus-4-6",
          providerID: "anthropic",
          cost: 0.05,
          tokens: {
            input: 1000,
            output: 500,
            reasoning: 0,
            cache: { read: 200, write: 50 },
          },
          time: { created: Date.now() - 2000, completed: Date.now() },
          parentID: "parent-1",
          mode: "normal",
          path: { cwd: "/tmp", root: "/tmp" },
          ...overrides,
        },
      },
    },
  };
}

describe("OtelMetricsPlugin", () => {
  let hooks: any;

  beforeAll(async () => {
    resetAllModules();

    hooks = await OtelMetricsPlugin({
      client: {} as any,
      project: { id: "proj-1", worktree: "/tmp", vcs: {} } as any,
      directory: "/tmp",
      worktree: "/tmp",
      $: {} as any,
      serverUrl: new URL("http://localhost:4096"),
    });
  });

  describe("hook registration", () => {
    test("all direct hooks are registered", () => {
      expect(typeof hooks["tool.execute.before"]).toBe("function");
      expect(typeof hooks["tool.execute.after"]).toBe("function");
      expect(typeof hooks["tool.execute.error"]).toBe("function");
      expect(typeof hooks["chat.message"]).toBe("function");
      expect(typeof hooks["permission.ask"]).toBe("function");
    });

    test("event handler is registered", () => {
      expect(typeof hooks.event).toBe("function");
    });
  });

  describe("error handling - try/catch wrapping", () => {
    test("tool.execute.before error does not propagate", async () => {
      // Pass null to cause TypeError; try/catch should swallow it
      await expect(
        hooks["tool.execute.before"](null, null),
      ).resolves.toBeUndefined();
    });

    test("tool.execute.after error does not propagate", async () => {
      await expect(
        hooks["tool.execute.after"](null, null),
      ).resolves.toBeUndefined();
    });

    test("tool.execute.error error does not propagate", async () => {
      await expect(
        hooks["tool.execute.error"](null, null),
      ).resolves.toBeUndefined();
    });

    test("chat.message error does not propagate", async () => {
      await expect(
        hooks["chat.message"](null, null),
      ).resolves.toBeUndefined();
    });

    test("permission.ask error does not propagate", async () => {
      await expect(
        hooks["permission.ask"](null, null),
      ).resolves.toBeUndefined();
    });

    test("event handler error does not propagate", async () => {
      // Pass event with null type to trigger error in switch
      await expect(
        hooks.event({ event: null }),
      ).resolves.toBeUndefined();
    });

    test("event handler with unknown event type does not propagate", async () => {
      await expect(
        hooks.event({ event: { type: "unknown.event", properties: {} } }),
      ).resolves.toBeUndefined();
    });
  });

  describe("pre-session behavior", () => {
    // These tests run before session.created is fired
    // (module state was reset in beforeAll, no session.created yet)

    test("session is not active before session.created", () => {
      expect(isSessionActive()).toBe(false);
    });

    test("tool.execute.before works before session.created (records start time)", async () => {
      await expect(
        hooks["tool.execute.before"](
          { tool: "Read", sessionID: "s1", callID: "pre-1" },
          { args: {} },
        ),
      ).resolves.toBeUndefined();
    });

    test("tool.execute.after silently ignored before session.created", async () => {
      // No crash, no event emitted (isSessionActive check in handleToolAfter)
      await expect(
        hooks["tool.execute.after"](
          { tool: "Read", sessionID: "s1", callID: "pre-2", args: {} },
          { title: "Read", output: "ok", metadata: {} },
        ),
      ).resolves.toBeUndefined();
    });

    test("message.updated silently ignored before session.created", async () => {
      await expect(
        hooks.event(makeAssistantMessage()),
      ).resolves.toBeUndefined();
    });

    test("chat.message silently ignored before session.created", async () => {
      await expect(
        hooks["chat.message"](
          { sessionID: "s1", messageID: "msg-1" },
          { message: {}, parts: [{ type: "text", text: "hello" }] },
        ),
      ).resolves.toBeUndefined();
    });
  });

  describe("session.created processing", () => {
    test("session becomes active after session.created event", async () => {
      await hooks.event(makeSessionCreatedEvent("test-sess-abc"));
      expect(isSessionActive()).toBe(true);
      expect(getSessionId()).toBe("test-sess-abc");
    });
  });

  describe("post-session hook behavior", () => {
    test("tool.execute.before records start time after session.created", async () => {
      await expect(
        hooks["tool.execute.before"](
          { tool: "Read", sessionID: "s1", callID: "post-1" },
          { args: {} },
        ),
      ).resolves.toBeUndefined();
    });

    test("tool.execute.after processes after session.created", async () => {
      await hooks["tool.execute.before"](
        { tool: "Read", sessionID: "s1", callID: "post-2" },
        { args: {} },
      );
      await expect(
        hooks["tool.execute.after"](
          { tool: "Read", sessionID: "s1", callID: "post-2", args: {} },
          { title: "Read", output: "contents", metadata: {} },
        ),
      ).resolves.toBeUndefined();
    });

    test("tool.execute.error processes after session.created", async () => {
      await hooks["tool.execute.before"](
        { tool: "Bash", sessionID: "s1", callID: "post-3" },
        { args: {} },
      );
      await expect(
        hooks["tool.execute.error"](
          { tool: "Bash", sessionID: "s1", callID: "post-3", args: {} },
          { error: new Error("command failed") },
        ),
      ).resolves.toBeUndefined();
    });

    test("chat.message processes after session.created", async () => {
      await expect(
        hooks["chat.message"](
          { sessionID: "s1", messageID: "msg-2" },
          { message: {}, parts: [{ type: "text", text: "hello world" }] },
        ),
      ).resolves.toBeUndefined();
    });

    test("permission.ask records permission after session.created", async () => {
      await expect(
        hooks["permission.ask"](
          {
            id: "perm-1",
            type: "write",
            callID: "call-perm-1",
            sessionID: "s1",
            messageID: "msg-1",
            title: "Write file",
            metadata: {},
            time: { created: Date.now() },
          },
          { status: "ask" },
        ),
      ).resolves.toBeUndefined();
    });

    test("permission.replied processes after session.created", async () => {
      // First record a permission
      await hooks["permission.ask"](
        {
          id: "perm-2",
          type: "write",
          callID: "call-perm-2",
          pattern: "src/test.ts",
          sessionID: "s1",
          messageID: "msg-1",
          title: "Write file",
          metadata: {},
          time: { created: Date.now() },
        },
        { status: "ask" },
      );

      // Then reply
      await expect(
        hooks.event({
          event: {
            type: "permission.replied",
            properties: {
              sessionID: "s1",
              permissionID: "perm-2",
              response: "allow",
            },
          },
        }),
      ).resolves.toBeUndefined();
    });

    test("message.updated processes assistant message after session.created", async () => {
      await expect(
        hooks.event(makeAssistantMessage({ id: "msg-post-session" })),
      ).resolves.toBeUndefined();
    });

    test("message.updated ignores user messages", async () => {
      await expect(
        hooks.event({
          event: {
            type: "message.updated",
            properties: {
              info: {
                id: "user-msg-1",
                sessionID: "s1",
                role: "user",
                time: { created: Date.now() },
              },
            },
          },
        }),
      ).resolves.toBeUndefined();
    });

    test("session.diff processes after session.created", async () => {
      await expect(
        hooks.event({
          event: {
            type: "session.diff",
            properties: {
              sessionID: "s1",
              diff: [
                {
                  file: "test.ts",
                  before: "",
                  after: "hello",
                  additions: 5,
                  deletions: 2,
                },
              ],
            },
          },
        }),
      ).resolves.toBeUndefined();
    });

    test("session.error processes after session.created", async () => {
      await expect(
        hooks.event({
          event: {
            type: "session.error",
            properties: {
              sessionID: "s1",
              error: {
                name: "UnknownError",
                data: { message: "Something went wrong" },
              },
            },
          },
        }),
      ).resolves.toBeUndefined();
    });

    test("session.error with missing error field is handled", async () => {
      await expect(
        hooks.event({
          event: {
            type: "session.error",
            properties: {
              sessionID: "s1",
            },
          },
        }),
      ).resolves.toBeUndefined();
    });

    test("session.idle is handled without error", async () => {
      await expect(
        hooks.event({
          event: {
            type: "session.idle",
            properties: { sessionID: "s1" },
          },
        }),
      ).resolves.toBeUndefined();
    });
  });

  describe("no output modification", () => {
    test("tool.execute.before does not modify output", async () => {
      const args = { file: "test.ts", content: "hello" };
      const output = { args: { ...args } };
      const originalArgs = { ...output.args };

      await hooks["tool.execute.before"](
        { tool: "Write", sessionID: "s1", callID: "immut-1" },
        output,
      );

      expect(output.args).toEqual(originalArgs);
    });

    test("permission.ask does not modify output", async () => {
      const output = { status: "ask" as const };
      const originalStatus = output.status;

      await hooks["permission.ask"](
        {
          id: "perm-immut",
          type: "read_file",
          sessionID: "s1",
          messageID: "msg-1",
          title: "Read file",
          metadata: {},
          time: { created: Date.now() },
        },
        output,
      );

      expect(output.status).toBe(originalStatus);
    });
  });
});
