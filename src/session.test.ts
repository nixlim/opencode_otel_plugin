import { describe, expect, test, beforeEach, mock } from "bun:test";
import {
  initSession,
  handleSessionCreated,
  getSessionId,
  isSessionActive,
  onSessionReset,
  _resetForTest,
} from "./session";
import { MeterProvider } from "@opentelemetry/sdk-metrics";

describe("session", () => {
  let meterProvider: MeterProvider;

  beforeEach(() => {
    _resetForTest();
    meterProvider = new MeterProvider();
    initSession(meterProvider);
  });

  test("isSessionActive() returns false before session.created", () => {
    expect(isSessionActive()).toBe(false);
  });

  test("getSessionId() returns null before session.created", () => {
    expect(getSessionId()).toBeNull();
  });

  test("after session.created, isSessionActive() returns true", () => {
    handleSessionCreated("oc-sess-abc", {});
    expect(isSessionActive()).toBe(true);
  });

  test("after session.created, getSessionId() returns the session id", () => {
    handleSessionCreated("oc-sess-abc", {});
    expect(getSessionId()).toBe("oc-sess-abc");
  });

  test("second session.created updates session id", () => {
    handleSessionCreated("oc-sess-abc", {});
    handleSessionCreated("sess-new", {});
    expect(getSessionId()).toBe("sess-new");
  });

  test("second session.created triggers reset callbacks", () => {
    const resetFn = mock(() => {});
    onSessionReset(resetFn);

    handleSessionCreated("oc-sess-abc", {});
    expect(resetFn).not.toHaveBeenCalled();

    handleSessionCreated("sess-new", {});
    expect(resetFn).toHaveBeenCalledTimes(1);
  });

  test("multiple reset callbacks are all called", () => {
    const reset1 = mock(() => {});
    const reset2 = mock(() => {});
    onSessionReset(reset1);
    onSessionReset(reset2);

    handleSessionCreated("first", {});
    handleSessionCreated("second", {});
    expect(reset1).toHaveBeenCalledTimes(1);
    expect(reset2).toHaveBeenCalledTimes(1);
  });

  test("reset callback error does not prevent other callbacks", () => {
    const reset1 = mock(() => {
      throw new Error("callback error");
    });
    const reset2 = mock(() => {});
    onSessionReset(reset1);
    onSessionReset(reset2);

    handleSessionCreated("first", {});
    handleSessionCreated("second", {});
    expect(reset1).toHaveBeenCalled();
    expect(reset2).toHaveBeenCalled();
  });

  test("session.created without init does not throw", () => {
    _resetForTest();
    // No initSession called
    expect(() => handleSessionCreated("test", {})).not.toThrow();
    expect(getSessionId()).toBe("test");
    expect(isSessionActive()).toBe(true);
  });
});
