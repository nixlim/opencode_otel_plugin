import { describe, expect, test, beforeEach, mock } from "bun:test";
import { initApiEvents, emitApiEvents, _resetForTest } from "./api";
import {
  handleSessionCreated,
  _resetForTest as resetSession,
} from "../session";
import { _resetForTest as resetAttributes } from "../attributes";

function createMockLoggerProvider() {
  const mockEmit = mock(() => {});
  const mockLoggerProvider = {
    getLogger: () => ({ emit: mockEmit }),
  } as any;

  return { mockLoggerProvider, mockEmit };
}

function makeMessage(overrides: any = {}) {
  return {
    id: overrides.id ?? "msg-1",
    role: "assistant" as const,
    modelID: overrides.modelID ?? "claude-opus-4-6",
    providerID: overrides.providerID,
    cost: overrides.cost ?? 0.05,
    tokens: overrides.tokens ?? {
      input: 2000,
      output: 800,
      cache: { read: 500, write: 100 },
    },
    time: overrides.time ?? { created: 1000, completed: 3500 },
    error: overrides.error,
  };
}

describe("api events", () => {
  let mockEmit: ReturnType<typeof mock>;

  beforeEach(() => {
    _resetForTest();
    resetSession();
    resetAttributes();

    const mocks = createMockLoggerProvider();
    mockEmit = mocks.mockEmit;
    initApiEvents(mocks.mockLoggerProvider);

    handleSessionCreated("test-session", {});
  });

  test("completed message emits api_request with correct attributes", () => {
    emitApiEvents(makeMessage());

    const requestCall = mockEmit.mock.calls.find(
      (c: any[]) => c[0].body === "opencode.api_request",
    );
    expect(requestCall).toBeDefined();

    const attrs = requestCall![0].attributes;
    expect(attrs.model).toBe("claude-opus-4-6");
    expect(attrs.cost_usd).toBe(0.05);
    expect(attrs.duration_ms).toBe(2500);
    expect(attrs.input_tokens).toBe(2000);
    expect(attrs.output_tokens).toBe(800);
    expect(attrs.cache_read_tokens).toBe(500);
    expect(attrs.cache_creation_tokens).toBe(100);
  });

  test("message with providerID includes provider attribute", () => {
    emitApiEvents(makeMessage({ providerID: "anthropic" }));

    const requestCall = mockEmit.mock.calls.find(
      (c: any[]) => c[0].body === "opencode.api_request",
    );
    expect(requestCall![0].attributes.provider).toBe("anthropic");
  });

  test("message without providerID omits provider attribute", () => {
    emitApiEvents(makeMessage());

    const requestCall = mockEmit.mock.calls.find(
      (c: any[]) => c[0].body === "opencode.api_request",
    );
    expect(requestCall![0].attributes.provider).toBeUndefined();
  });

  test("api error with type=api and status=429 includes status_code", () => {
    emitApiEvents(
      makeMessage({
        error: { type: "api", message: "rate_limit", status: 429 },
      }),
    );

    const errorCall = mockEmit.mock.calls.find(
      (c: any[]) => c[0].body === "opencode.api_error",
    );
    expect(errorCall).toBeDefined();
    expect(errorCall![0].attributes.error).toBe("rate_limit");
    expect(errorCall![0].attributes.status_code).toBe(429);
    expect(errorCall![0].attributes.attempt).toBe(0);
  });

  test("api error with type=unknown omits status_code", () => {
    emitApiEvents(
      makeMessage({
        error: { type: "unknown", message: "Connection reset" },
      }),
    );

    const errorCall = mockEmit.mock.calls.find(
      (c: any[]) => c[0].body === "opencode.api_error",
    );
    expect(errorCall).toBeDefined();
    expect(errorCall![0].attributes.error).toBe("Connection reset");
    expect(errorCall![0].attributes.status_code).toBeUndefined();
  });

  test("message with both error and tokens emits both events", () => {
    emitApiEvents(
      makeMessage({
        error: { type: "api", message: "rate_limit", status: 429 },
      }),
    );

    const bodies = mockEmit.mock.calls.map((c: any[]) => c[0].body);
    expect(bodies).toContain("opencode.api_request");
    expect(bodies).toContain("opencode.api_error");
  });

  test("duration_ms computed as time.completed - time.created", () => {
    emitApiEvents(makeMessage({ time: { created: 1000, completed: 3500 } }));

    const requestCall = mockEmit.mock.calls.find(
      (c: any[]) => c[0].body === "opencode.api_request",
    );
    expect(requestCall![0].attributes.duration_ms).toBe(2500);
  });

  test("message without time.completed is skipped", () => {
    emitApiEvents(makeMessage({ time: { created: 1000 } }));
    expect(mockEmit).not.toHaveBeenCalled();
  });

  test("duplicate message ID is skipped (dedup)", () => {
    emitApiEvents(makeMessage({ id: "msg-dup" }));
    emitApiEvents(makeMessage({ id: "msg-dup" }));

    const requestCalls = mockEmit.mock.calls.filter(
      (c: any[]) => c[0].body === "opencode.api_request",
    );
    expect(requestCalls).toHaveLength(1);
  });

  test("different message IDs both emit", () => {
    emitApiEvents(makeMessage({ id: "msg-a" }));
    emitApiEvents(makeMessage({ id: "msg-b" }));

    const requestCalls = mockEmit.mock.calls.filter(
      (c: any[]) => c[0].body === "opencode.api_request",
    );
    expect(requestCalls).toHaveLength(2);
  });

  test("api_error includes duration_ms", () => {
    emitApiEvents(
      makeMessage({
        error: { type: "api", message: "rate_limit", status: 429 },
        time: { created: 1000, completed: 4000 },
      }),
    );

    const errorCall = mockEmit.mock.calls.find(
      (c: any[]) => c[0].body === "opencode.api_error",
    );
    expect(errorCall).toBeDefined();
    expect(errorCall![0].attributes.duration_ms).toBe(3000);
  });
});
