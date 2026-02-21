import { SeverityNumber } from "@opentelemetry/api-logs";
import type { LoggerProvider } from "@opentelemetry/sdk-logs";
import { METER_NAME } from "../pipeline";
import { getStandardAttributes } from "../attributes";
import { isSessionActive, onSessionReset } from "../session";

export interface PermissionRecord {
  type: string;
  callID?: string;
  pattern?: string | string[];
  metadata?: Record<string, unknown>;
}

let logger: ReturnType<LoggerProvider["getLogger"]> | null = null;
const pendingPermissions = new Map<string, PermissionRecord>();
const permissionsByCallID = new Map<string, PermissionRecord>();

export function initPermissions(loggerProvider: LoggerProvider): void {
  logger = loggerProvider.getLogger(METER_NAME);
  onSessionReset(() => {
    pendingPermissions.clear();
    permissionsByCallID.clear();
  });
}

export function mapResponse(response: string): string {
  if (response === "allow") return "accept";
  if (response === "deny") return "reject";
  return "unknown";
}

export function handlePermissionAsk(input: {
  id: string;
  type: string;
  callID?: string;
  pattern?: string | string[];
  metadata?: Record<string, unknown>;
}): void {
  if (!isSessionActive()) return;
  const record: PermissionRecord = {
    type: input.type,
    callID: input.callID,
    pattern: input.pattern,
    metadata: input.metadata,
  };
  pendingPermissions.set(input.id, record);
  if (input.callID) {
    permissionsByCallID.set(input.callID, record);
  }
}

export function handlePermissionReplied(
  permissionID: string,
  response: string,
): { record: PermissionRecord; decision: string } | undefined {
  const record = pendingPermissions.get(permissionID);
  if (!record) return undefined;

  pendingPermissions.delete(permissionID);

  const decision = mapResponse(response);

  if (logger) {
    logger.emit({
      severityNumber: SeverityNumber.INFO,
      body: "opencode.tool_decision",
      attributes: {
        tool_name: record.type,
        decision,
        source: "user",
        ...getStandardAttributes(),
      },
    });
  }

  return { record, decision };
}

export function getPermissionByCallID(
  callID: string,
): PermissionRecord | undefined {
  return permissionsByCallID.get(callID);
}

export function _resetForTest(): void {
  logger = null;
  pendingPermissions.clear();
  permissionsByCallID.clear();
}
