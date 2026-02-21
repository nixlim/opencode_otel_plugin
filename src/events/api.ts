import type { Logger } from "@opentelemetry/api-logs";
import { SeverityNumber } from "@opentelemetry/api-logs";
import type { LoggerProvider } from "@opentelemetry/sdk-logs";
import { METER_NAME } from "../pipeline";
import { getStandardAttributes } from "../attributes";
import { isSessionActive, onSessionReset } from "../session";
import type { AssistantMessage } from "../types";

export type { AssistantMessage };

let logger: Logger | null = null;
let lastProcessedId: string | null = null;

export function initApiEvents(loggerProvider: LoggerProvider): void {
  logger = loggerProvider.getLogger(METER_NAME);
  onSessionReset(() => {
    lastProcessedId = null;
  });
}

export function emitApiEvents(message: AssistantMessage): void {
  if (message.time.completed == null) return;
  if (!isSessionActive()) return;
  if (!logger) return;
  if (message.id === lastProcessedId) return;
  lastProcessedId = message.id;

  const attrs = getStandardAttributes();
  const durationMs = message.time.completed - message.time.created;

  const requestAttrs: Record<string, string | number> = {
    ...attrs,
    model: message.modelID,
    cost_usd: message.cost,
    duration_ms: durationMs,
    input_tokens: message.tokens.input,
    output_tokens: message.tokens.output,
    cache_read_tokens: message.tokens.cache?.read ?? 0,
    cache_creation_tokens: message.tokens.cache?.write ?? 0,
  };

  if (message.providerID) {
    requestAttrs.provider = message.providerID;
  }

  logger.emit({
    severityNumber: SeverityNumber.INFO,
    body: "opencode.api_request",
    attributes: requestAttrs,
  });

  if (message.error) {
    const errorAttrs: Record<string, string | number> = {
      ...attrs,
      model: message.modelID,
      error: message.error.message,
      duration_ms: durationMs,
      attempt: 0,
    };

    if (message.error.type === "api" && message.error.status != null) {
      errorAttrs.status_code = message.error.status;
    }

    logger.emit({
      severityNumber: SeverityNumber.ERROR,
      body: "opencode.api_error",
      attributes: errorAttrs,
    });
  }
}

export function _resetForTest(): void {
  logger = null;
  lastProcessedId = null;
}
