import type { Counter } from "@opentelemetry/api";
import type { MeterProvider } from "@opentelemetry/sdk-metrics";
import { METER_NAME } from "./pipeline";

let sessionId: string | null = null;
let sessionCounter: Counter | null = null;
let onResetCallbacks: Array<() => void> = [];

export function initSession(meterProvider: MeterProvider): void {
  const meter = meterProvider.getMeter(METER_NAME);
  sessionCounter = meter.createCounter("opencode.session.count", {
    description: "Sessions started",
    unit: "count",
  });
}

export function handleSessionCreated(id: string, attributes: Record<string, string>): void {
  // Reset state if this is a new session
  if (sessionId !== null) {
    resetState();
  }
  sessionId = id;

  if (sessionCounter) {
    sessionCounter.add(1, { ...attributes, "session.id": id });
  }
}

export function getSessionId(): string | null {
  return sessionId;
}

export function isSessionActive(): boolean {
  return sessionId !== null;
}

export function onSessionReset(callback: () => void): void {
  onResetCallbacks.push(callback);
}

function resetState(): void {
  for (const cb of onResetCallbacks) {
    try {
      cb();
    } catch {
      // ignore errors in reset callbacks
    }
  }
}

/** For testing: fully clear session state and callbacks */
export function _resetForTest(): void {
  sessionId = null;
  sessionCounter = null;
  onResetCallbacks = [];
}
