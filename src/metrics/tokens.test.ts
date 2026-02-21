import { describe, expect, test, beforeEach, mock } from "bun:test";
import {
  initTokenMetrics,
  processTokenMetrics,
  _resetForTest,
} from "./tokens";
import {
  handleSessionCreated,
  _resetForTest as resetSession,
} from "../session";
import { _resetForTest as resetAttributes } from "../attributes";

function createMockMeterProvider() {
  const mockTokenAdd = mock(() => {});
  const mockCostAdd = mock(() => {});

  const mockMeterProvider = {
    getMeter: () => ({
      createCounter: (name: string) => {
        if (name === "opencode.token.usage") return { add: mockTokenAdd };
        if (name === "opencode.cost.usage") return { add: mockCostAdd };
        return { add: mock(() => {}) };
      },
    }),
  } as any;

  return { mockMeterProvider, mockTokenAdd, mockCostAdd };
}

function makeMessage(overrides: any = {}) {
  return {
    id: overrides.id ?? "msg-1",
    role: "assistant" as const,
    modelID: overrides.modelID ?? "claude-opus-4-6",
    providerID: overrides.providerID ?? "anthropic",
    cost: overrides.cost ?? 0.05,
    tokens: overrides.tokens ?? {
      input: 1000,
      output: 500,
      reasoning: 200,
      cache: { read: 300, write: 50 },
    },
    time: overrides.time ?? { created: 1000, completed: 3500 },
    error: overrides.error,
  };
}

describe("token metrics", () => {
  let mockTokenAdd: ReturnType<typeof mock>;
  let mockCostAdd: ReturnType<typeof mock>;

  beforeEach(() => {
    _resetForTest();
    resetSession();
    resetAttributes();

    const mocks = createMockMeterProvider();
    mockTokenAdd = mocks.mockTokenAdd;
    mockCostAdd = mocks.mockCostAdd;
    initTokenMetrics(mocks.mockMeterProvider);

    handleSessionCreated("test-session", {});
  });

  test("five data points emitted for message with all token fields", () => {
    processTokenMetrics(makeMessage());

    expect(mockTokenAdd).toHaveBeenCalledTimes(5);
    const types = mockTokenAdd.mock.calls.map((c: any[]) => c[1].type);
    expect(types).toContain("input");
    expect(types).toContain("output");
    expect(types).toContain("cacheRead");
    expect(types).toContain("cacheCreation");
    expect(types).toContain("reasoning");
  });

  test("correct token values emitted", () => {
    processTokenMetrics(makeMessage());

    const byType: Record<string, number> = {};
    for (const c of mockTokenAdd.mock.calls) {
      byType[c[1].type] = c[0];
    }

    expect(byType.input).toBe(1000);
    expect(byType.output).toBe(500);
    expect(byType.cacheRead).toBe(300);
    expect(byType.cacheCreation).toBe(50);
    expect(byType.reasoning).toBe(200);
  });

  test("no reasoning data point when reasoning=0", () => {
    processTokenMetrics(
      makeMessage({
        tokens: {
          input: 100,
          output: 50,
          reasoning: 0,
          cache: { read: 0, write: 0 },
        },
      }),
    );

    const types = mockTokenAdd.mock.calls.map((c: any[]) => c[1].type);
    expect(types).not.toContain("reasoning");
    expect(mockTokenAdd).toHaveBeenCalledTimes(4);
  });

  test("reasoning data point emitted when reasoning=200", () => {
    processTokenMetrics(
      makeMessage({
        tokens: {
          input: 100,
          output: 50,
          reasoning: 200,
          cache: { read: 0, write: 0 },
        },
      }),
    );

    const reasoningCalls = mockTokenAdd.mock.calls.filter(
      (c: any[]) => c[1].type === "reasoning",
    );
    expect(reasoningCalls).toHaveLength(1);
    expect(reasoningCalls[0][0]).toBe(200);
  });

  test("missing cache and reasoning fields default to 0", () => {
    processTokenMetrics(
      makeMessage({ tokens: { input: 100, output: 50 } }),
    );

    const byType: Record<string, number> = {};
    for (const c of mockTokenAdd.mock.calls) {
      byType[c[1].type] = c[0];
    }

    expect(byType.cacheRead).toBe(0);
    expect(byType.cacheCreation).toBe(0);
    expect(byType.reasoning).toBeUndefined();
    expect(mockTokenAdd).toHaveBeenCalledTimes(4);
  });

  test("empty cache object defaults read and write to 0", () => {
    processTokenMetrics(
      makeMessage({ tokens: { input: 100, output: 50, cache: {} } }),
    );

    const byType: Record<string, number> = {};
    for (const c of mockTokenAdd.mock.calls) {
      byType[c[1].type] = c[0];
    }

    expect(byType.cacheRead).toBe(0);
    expect(byType.cacheCreation).toBe(0);
  });

  test("reasoning=null treated as 0 and not emitted", () => {
    processTokenMetrics(
      makeMessage({
        tokens: {
          input: 100,
          output: 50,
          reasoning: null,
          cache: { read: 0, write: 0 },
        },
      }),
    );

    const types = mockTokenAdd.mock.calls.map((c: any[]) => c[1].type);
    expect(types).not.toContain("reasoning");
  });

  test("cost emitted with correct value and model attribute", () => {
    processTokenMetrics(
      makeMessage({ cost: 0.0425, modelID: "claude-opus-4-6" }),
    );

    expect(mockCostAdd).toHaveBeenCalledTimes(1);
    expect(mockCostAdd.mock.calls[0][0]).toBe(0.0425);
    expect(mockCostAdd.mock.calls[0][1].model).toBe("claude-opus-4-6");
  });

  test("negative cost rejected with warning logged", () => {
    const origWarn = console.warn;
    const warnMock = mock(() => {});
    console.warn = warnMock;

    try {
      processTokenMetrics(makeMessage({ cost: -1 }));
      expect(mockCostAdd).not.toHaveBeenCalled();
      expect(warnMock).toHaveBeenCalled();
    } finally {
      console.warn = origWarn;
    }
  });

  test("cumulative: two messages input=1000 then input=500 totals 1500", () => {
    processTokenMetrics(
      makeMessage({
        id: "msg-1",
        tokens: { input: 1000, output: 500, cache: { read: 0, write: 0 } },
      }),
    );
    processTokenMetrics(
      makeMessage({
        id: "msg-2",
        tokens: { input: 500, output: 200, cache: { read: 0, write: 0 } },
      }),
    );

    const inputCalls = mockTokenAdd.mock.calls.filter(
      (c: any[]) => c[1].type === "input",
    );
    expect(inputCalls).toHaveLength(2);
    expect(inputCalls[0][0] + inputCalls[1][0]).toBe(1500);
  });

  test("message with time.completed undefined emits no metrics", () => {
    processTokenMetrics(makeMessage({ time: { created: 1000 } }));

    expect(mockTokenAdd).not.toHaveBeenCalled();
    expect(mockCostAdd).not.toHaveBeenCalled();
  });

  test("duplicate message ID emits no duplicate metrics", () => {
    processTokenMetrics(makeMessage({ id: "msg-99" }));
    processTokenMetrics(makeMessage({ id: "msg-99" }));

    // Only 5 calls from first message, none from duplicate
    expect(mockTokenAdd).toHaveBeenCalledTimes(5);
  });

  test("message with error AND valid tokens/cost still emits metrics", () => {
    processTokenMetrics(
      makeMessage({
        error: { type: "api", message: "rate_limit", status: 429 },
      }),
    );

    expect(mockTokenAdd.mock.calls.length).toBeGreaterThan(0);
    expect(mockCostAdd).toHaveBeenCalledTimes(1);
  });
});
