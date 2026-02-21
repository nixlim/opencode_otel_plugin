import { describe, test, expect, beforeEach, mock } from "bun:test";
import { SeverityNumber } from "@opentelemetry/api-logs";
import {
  initSessionError,
  handleSessionError,
  _resetForTest,
} from "./session-error";
import {
  handleSessionCreated,
  _resetForTest as resetSession,
} from "../session";
import { _resetForTest as resetAttributes } from "../attributes";

function createMockLoggerProvider() {
  const emitted: any[] = [];
  const mockLogger = {
    emit: mock((record: any) => {
      emitted.push(record);
    }),
  };
  const provider = {
    getLogger: mock(() => mockLogger),
  } as any;
  return { provider, mockLogger, emitted };
}

describe("session-error", () => {
  beforeEach(() => {
    _resetForTest();
    resetSession();
    resetAttributes();
  });

  test("error with message and type -> event with both", () => {
    const { provider, emitted } = createMockLoggerProvider();
    initSessionError(provider);
    handleSessionCreated("sess-1", {});

    handleSessionError({ message: "something broke", type: "runtime" });

    expect(emitted).toHaveLength(1);
    expect(emitted[0].attributes["event.name"]).toBe(
      "opencode.session_error",
    );
    expect(emitted[0].attributes.error).toBe("something broke");
    expect(emitted[0].attributes.error_type).toBe("runtime");
  });

  test("error with only message -> event without error_type", () => {
    const { provider, emitted } = createMockLoggerProvider();
    initSessionError(provider);
    handleSessionCreated("sess-1", {});

    handleSessionError({ message: "something broke" });

    expect(emitted).toHaveLength(1);
    expect(emitted[0].attributes.error).toBe("something broke");
    expect(emitted[0].attributes.error_type).toBeUndefined();
  });

  test("error before session.created -> no event", () => {
    const { provider, emitted } = createMockLoggerProvider();
    initSessionError(provider);

    handleSessionError({ message: "early error" });

    expect(emitted).toHaveLength(0);
  });

  test("severity is ERROR", () => {
    const { provider, emitted } = createMockLoggerProvider();
    initSessionError(provider);
    handleSessionCreated("sess-1", {});

    handleSessionError({ message: "test error" });

    expect(emitted[0].severityNumber).toBe(SeverityNumber.ERROR);
  });

  test("body is 'opencode.session_error'", () => {
    const { provider, emitted } = createMockLoggerProvider();
    initSessionError(provider);
    handleSessionCreated("sess-1", {});

    handleSessionError({ message: "test" });

    expect(emitted[0].body).toBe("opencode.session_error");
  });

  test("includes standard attributes", () => {
    const { provider, emitted } = createMockLoggerProvider();
    initSessionError(provider);
    handleSessionCreated("sess-1", {});

    handleSessionError({ message: "test" });

    expect(emitted[0].attributes["session.id"]).toBe("sess-1");
    expect(emitted[0].attributes.model).toBeDefined();
  });

  test("without init (no logger), handleSessionError does not throw", () => {
    handleSessionCreated("sess-1", {});
    expect(() =>
      handleSessionError({ message: "no logger" }),
    ).not.toThrow();
  });

  test("error with empty type string -> error_type not set", () => {
    const { provider, emitted } = createMockLoggerProvider();
    initSessionError(provider);
    handleSessionCreated("sess-1", {});

    handleSessionError({ message: "test", type: "" });

    expect(emitted[0].attributes.error_type).toBeUndefined();
  });
});
