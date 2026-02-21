import { describe, expect, test, beforeEach, mock } from "bun:test";
import { handleChatMessage } from "./prompts";
import { _resetForTest as resetSession, handleSessionCreated } from "../session";
import { _resetForTest as resetAttributes, getPromptId } from "../attributes";
import type { Config } from "../config";

function makeConfig(overrides?: Partial<Config>): Config {
  return {
    endpoint: "localhost:4317",
    protocol: "grpc",
    metricInterval: 5000,
    logInterval: 2000,
    logUserPrompts: false,
    logToolDetails: false,
    ...overrides,
  };
}

function createMockLoggerProvider() {
  const emitted: Array<{ body: any; attributes: any; severityNumber: any }> = [];
  const emitFn = mock((record: any) => {
    emitted.push({
      body: record.body,
      attributes: record.attributes,
      severityNumber: record.severityNumber,
    });
  });
  const loggerProvider = {
    getLogger: () => ({ emit: emitFn }),
  } as any;
  return { loggerProvider, emitted, emitFn };
}

describe("prompt events", () => {
  beforeEach(() => {
    resetSession();
    resetAttributes();
    handleSessionCreated("test-session", {});
  });

  test("TextPart with logUserPrompts=false → prompt_length set, no prompt", () => {
    const { loggerProvider, emitted } = createMockLoggerProvider();
    const config = makeConfig({ logUserPrompts: false });

    handleChatMessage(loggerProvider, config, {
      sessionID: "s1",
      messageID: "msg-1",
    }, {
      message: {},
      parts: [{ type: "text", text: "Fix the login bug" }],
    });

    expect(emitted).toHaveLength(1);
    expect(emitted[0]!.body).toBe("opencode.user_prompt");
    expect(emitted[0]!.attributes.prompt_length).toBe(17);
    expect(emitted[0]!.attributes.prompt).toBeUndefined();
  });

  test("TextPart with logUserPrompts=true → prompt_length set, prompt included", () => {
    const { loggerProvider, emitted } = createMockLoggerProvider();
    const config = makeConfig({ logUserPrompts: true });

    handleChatMessage(loggerProvider, config, {
      sessionID: "s1",
      messageID: "msg-2",
    }, {
      message: {},
      parts: [{ type: "text", text: "Fix the login bug" }],
    });

    expect(emitted).toHaveLength(1);
    expect(emitted[0]!.attributes.prompt_length).toBe(17);
    expect(emitted[0]!.attributes.prompt).toBe("Fix the login bug");
  });

  test("mixed parts with FilePart → FilePart excluded from length", () => {
    const { loggerProvider, emitted } = createMockLoggerProvider();
    const config = makeConfig({ logUserPrompts: true });

    handleChatMessage(loggerProvider, config, {
      sessionID: "s1",
      messageID: "msg-3",
    }, {
      message: {},
      parts: [
        { type: "text", text: "Hello " },
        { type: "file", path: "/some/file.ts" },
        { type: "text", text: "World" },
      ],
    });

    expect(emitted).toHaveLength(1);
    expect(emitted[0]!.attributes.prompt_length).toBe(11); // "Hello " + "World"
    expect(emitted[0]!.attributes.prompt).toBe("Hello World");
  });

  test("logUserPrompts=true, multi-part → concatenated text", () => {
    const { loggerProvider, emitted } = createMockLoggerProvider();
    const config = makeConfig({ logUserPrompts: true });

    handleChatMessage(loggerProvider, config, {
      sessionID: "s1",
      messageID: "msg-4",
    }, {
      message: {},
      parts: [
        { type: "text", text: "Part one " },
        { type: "text", text: "Part two " },
        { type: "text", text: "Part three" },
      ],
    });

    expect(emitted).toHaveLength(1);
    expect(emitted[0]!.attributes.prompt).toBe("Part one Part two Part three");
    expect(emitted[0]!.attributes.prompt_length).toBe(28);
  });

  test("text > 65536 → truncated, prompt_length=original", () => {
    const { loggerProvider, emitted } = createMockLoggerProvider();
    const config = makeConfig({ logUserPrompts: true });

    const longText = "x".repeat(70_000);

    handleChatMessage(loggerProvider, config, {
      sessionID: "s1",
      messageID: "msg-5",
    }, {
      message: {},
      parts: [{ type: "text", text: longText }],
    });

    expect(emitted).toHaveLength(1);
    expect(emitted[0]!.attributes.prompt_length).toBe(70_000);
    const prompt = emitted[0]!.attributes.prompt as string;
    expect(prompt.endsWith("...[truncated]")).toBe(true);
    expect(prompt.length).toBe(65_536 + "...[truncated]".length);
  });

  test("parts=[] → prompt_length=0", () => {
    const { loggerProvider, emitted } = createMockLoggerProvider();
    const config = makeConfig({ logUserPrompts: true });

    handleChatMessage(loggerProvider, config, {
      sessionID: "s1",
      messageID: "msg-6",
    }, {
      message: {},
      parts: [],
    });

    expect(emitted).toHaveLength(1);
    expect(emitted[0]!.attributes.prompt_length).toBe(0);
    // Empty string prompt when logUserPrompts=true
    expect(emitted[0]!.attributes.prompt).toBe("");
  });

  test("input.messageID set → prompt.id attribute set", () => {
    const { loggerProvider, emitted } = createMockLoggerProvider();
    const config = makeConfig();

    handleChatMessage(loggerProvider, config, {
      sessionID: "s1",
      messageID: "uuid-1234-5678",
    }, {
      message: {},
      parts: [{ type: "text", text: "test" }],
    });

    expect(getPromptId()).toBe("uuid-1234-5678");
    expect(emitted).toHaveLength(1);
    expect(emitted[0]!.attributes["prompt.id"]).toBe("uuid-1234-5678");
  });

  test("no messageID → prompt.id not set", () => {
    const { loggerProvider, emitted } = createMockLoggerProvider();
    const config = makeConfig();

    handleChatMessage(loggerProvider, config, {
      sessionID: "s1",
    }, {
      message: {},
      parts: [{ type: "text", text: "test" }],
    });

    expect(emitted).toHaveLength(1);
    // prompt.id should not be in standard attributes since no messageID was set
    // (it was reset in beforeEach)
    expect(emitted[0]!.attributes["prompt.id"]).toBeUndefined();
  });

  test("does not modify output.message or output.parts", () => {
    const { loggerProvider } = createMockLoggerProvider();
    const config = makeConfig({ logUserPrompts: true });

    const parts = [
      { type: "text", text: "Hello" },
      { type: "file", path: "/test.ts" },
    ];
    const message = { id: "m1", role: "user" };
    const output = { message: { ...message }, parts: [...parts] };

    handleChatMessage(loggerProvider, config, {
      sessionID: "s1",
      messageID: "msg-immut",
    }, output);

    expect(output.message).toEqual(message);
    expect(output.parts).toEqual(parts);
  });

  test("no session active → no event emitted", () => {
    resetSession();
    const { loggerProvider, emitted } = createMockLoggerProvider();
    const config = makeConfig();

    handleChatMessage(loggerProvider, config, {
      sessionID: "s1",
    }, {
      message: {},
      parts: [{ type: "text", text: "test" }],
    });

    expect(emitted).toHaveLength(0);
  });

  test("standard attributes included in prompt events", () => {
    const { loggerProvider, emitted } = createMockLoggerProvider();
    const config = makeConfig();

    handleChatMessage(loggerProvider, config, {
      sessionID: "s1",
      messageID: "msg-std",
    }, {
      message: {},
      parts: [{ type: "text", text: "test" }],
    });

    expect(emitted).toHaveLength(1);
    expect(emitted[0]!.attributes["session.id"]).toBe("test-session");
  });
});
