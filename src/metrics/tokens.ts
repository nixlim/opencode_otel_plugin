import type { Counter } from "@opentelemetry/api";
import type { MeterProvider } from "@opentelemetry/sdk-metrics";
import { METER_NAME } from "../pipeline";
import { getStandardAttributes, updateModel } from "../attributes";
import { isSessionActive, onSessionReset } from "../session";
import type { AssistantMessage } from "../types";

export type { AssistantMessage };

let tokenCounter: Counter | null = null;
let costCounter: Counter | null = null;
let lastProcessedId: string | null = null;

export function initTokenMetrics(meterProvider: MeterProvider): void {
  const meter = meterProvider.getMeter(METER_NAME);

  tokenCounter = meter.createCounter("opencode.token.usage", {
    description: "Token consumption",
    unit: "tokens",
  });

  costCounter = meter.createCounter("opencode.cost.usage", {
    description: "Session cost",
    unit: "USD",
  });

  onSessionReset(() => {
    lastProcessedId = null;
  });
}

export function processTokenMetrics(message: AssistantMessage): void {
  if (message.time.completed == null) return;
  if (!isSessionActive()) return;
  if (message.id === lastProcessedId) return;

  lastProcessedId = message.id;
  updateModel(message.modelID);

  const attrs = getStandardAttributes();

  if (tokenCounter) {
    tokenCounter.add(message.tokens.input, { ...attrs, type: "input" });
    tokenCounter.add(message.tokens.output, { ...attrs, type: "output" });

    const cacheRead = message.tokens.cache?.read ?? 0;
    const cacheWrite = message.tokens.cache?.write ?? 0;
    tokenCounter.add(cacheRead, { ...attrs, type: "cacheRead" });
    tokenCounter.add(cacheWrite, { ...attrs, type: "cacheCreation" });

    const reasoning = message.tokens.reasoning ?? 0;
    if (reasoning > 0) {
      tokenCounter.add(reasoning, { ...attrs, type: "reasoning" });
    }
  }

  if (costCounter) {
    if (message.cost < 0) {
      console.warn(
        `[otel-plugin] Negative cost value ${message.cost} rejected for message ${message.id}`,
      );
    } else {
      costCounter.add(message.cost, attrs);
    }
  }
}

export function _resetForTest(): void {
  tokenCounter = null;
  costCounter = null;
  lastProcessedId = null;
}
