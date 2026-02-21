import { SeverityNumber } from "@opentelemetry/api-logs";
import type { LoggerProvider } from "@opentelemetry/sdk-logs";
import { METER_NAME } from "../pipeline";
import { getStandardAttributes } from "../attributes";
import { isSessionActive } from "../session";

let logger: ReturnType<LoggerProvider["getLogger"]> | null = null;

export function initSessionError(loggerProvider: LoggerProvider): void {
  logger = loggerProvider.getLogger(METER_NAME);
}

export function handleSessionError(error: {
  message: string;
  type?: string;
}): void {
  if (!isSessionActive()) return;
  if (!logger) return;

  const attrs: Record<string, string> = {
    ...getStandardAttributes(),
    "event.name": "opencode.session_error",
    error: error.message,
  };

  if (error.type) {
    attrs.error_type = error.type;
  }

  logger.emit({
    severityNumber: SeverityNumber.ERROR,
    body: "opencode.session_error",
    attributes: attrs,
  });
}

export function _resetForTest(): void {
  logger = null;
}
