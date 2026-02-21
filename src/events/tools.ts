import { SeverityNumber } from "@opentelemetry/api-logs";
import type { LoggerProvider } from "@opentelemetry/sdk-logs";
import type { Config } from "../config";
import { getStandardAttributes } from "../attributes";
import { isSessionActive, onSessionReset } from "../session";
import { METER_NAME } from "../pipeline";

const ORPHAN_TTL_MS = 600_000; // 10 minutes
const TOOL_PARAMS_MAX_LEN = 4096;

/** Stored start timestamps keyed by callID */
const startTimestamps = new Map<string, number>();

/** Permission decisions keyed by callID */
export interface PermissionDecision {
  decision: string;
  source: string;
}

const permissionDecisions = new Map<string, PermissionDecision>();

export function initTools(): void {
  onSessionReset(() => {
    startTimestamps.clear();
    permissionDecisions.clear();
  });
}

export function recordPermissionDecision(
  callID: string,
  decision: string,
  source: string,
): void {
  permissionDecisions.set(callID, { decision, source });
}

function sweepOrphans(now: number): void {
  for (const [callID, timestamp] of startTimestamps) {
    if (now - timestamp > ORPHAN_TTL_MS) {
      startTimestamps.delete(callID);
    }
  }
}

export function handleToolBefore(
  input: { tool: string; sessionID: string; callID: string },
  _output: { args: unknown },
): void {
  if (!isSessionActive()) return;
  startTimestamps.set(input.callID, Date.now());
}

export function handleToolAfter(
  loggerProvider: LoggerProvider,
  config: Config,
  input: { tool: string; sessionID: string; callID: string; args: unknown },
  _output: { title: string; output: string; metadata: unknown },
): void {
  if (!isSessionActive()) return;

  const now = Date.now();
  sweepOrphans(now);

  const attrs: Record<string, string | number | boolean> = {
    ...getStandardAttributes(),
    tool_name: input.tool,
    success: true,
  };

  const startTime = startTimestamps.get(input.callID);
  if (startTime !== undefined) {
    attrs.duration_ms = now - startTime;
    startTimestamps.delete(input.callID);
  }

  if (config.logToolDetails && input.args !== undefined) {
    let params = JSON.stringify(input.args);
    if (params.length > TOOL_PARAMS_MAX_LEN) {
      params = params.substring(0, TOOL_PARAMS_MAX_LEN) + "...[truncated]";
    }
    attrs.tool_parameters = params;
  }

  const perm = permissionDecisions.get(input.callID);
  if (perm) {
    attrs.decision = perm.decision;
    attrs.source = perm.source;
    permissionDecisions.delete(input.callID);
  }

  const logger = loggerProvider.getLogger(METER_NAME);
  logger.emit({
    severityNumber: SeverityNumber.INFO,
    body: "opencode.tool_result",
    attributes: attrs,
  });
}

export function handleToolError(
  loggerProvider: LoggerProvider,
  config: Config,
  input: { tool: string; sessionID: string; callID: string; args: unknown },
  output: { error: Error; result?: { title: string; output: string; metadata: unknown } },
): void {
  if (!isSessionActive()) return;

  const now = Date.now();
  sweepOrphans(now);

  const attrs: Record<string, string | number | boolean> = {
    ...getStandardAttributes(),
    tool_name: input.tool,
    success: false,
    error: output.error.message,
  };

  const startTime = startTimestamps.get(input.callID);
  if (startTime !== undefined) {
    attrs.duration_ms = now - startTime;
    startTimestamps.delete(input.callID);
  }

  if (config.logToolDetails && input.args !== undefined) {
    let params = JSON.stringify(input.args);
    if (params.length > TOOL_PARAMS_MAX_LEN) {
      params = params.substring(0, TOOL_PARAMS_MAX_LEN) + "...[truncated]";
    }
    attrs.tool_parameters = params;
  }

  const perm = permissionDecisions.get(input.callID);
  if (perm) {
    attrs.decision = perm.decision;
    attrs.source = perm.source;
    permissionDecisions.delete(input.callID);
  }

  const logger = loggerProvider.getLogger(METER_NAME);
  logger.emit({
    severityNumber: SeverityNumber.ERROR,
    body: "opencode.tool_result",
    attributes: attrs,
  });
}

/** For testing: clear all internal state */
export function _resetForTest(): void {
  startTimestamps.clear();
  permissionDecisions.clear();
}
