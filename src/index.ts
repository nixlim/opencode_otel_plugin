import type { Plugin } from "@opencode-ai/plugin";
import { SeverityNumber } from "@opentelemetry/api-logs";
import { resolveConfig } from "./config";
import { initPipeline, getAppVersion, METER_NAME } from "./pipeline";
import { initSession, handleSessionCreated, isSessionActive, onSessionReset } from "./session";
import { gracefulShutdown } from "./shutdown";
import { getStandardAttributes } from "./attributes";
import { initTokenMetrics, processTokenMetrics } from "./metrics/tokens";
import { initLoc, handleSessionDiff } from "./metrics/loc";
import { initEdits, handleEditDecision } from "./metrics/edits";
import {
  initActiveTime,
  addToolInterval,
  addLlmInterval,
} from "./metrics/active-time";
import {
  initTools,
  handleToolBefore,
  handleToolAfter,
  handleToolError,
  recordPermissionDecision,
} from "./events/tools";
import { handleChatMessage } from "./events/prompts";
import {
  initPermissions,
  handlePermissionAsk,
  handlePermissionReplied,
} from "./events/permissions";
import { initApiEvents, emitApiEvents } from "./events/api";
import { initSessionError, handleSessionError } from "./events/session-error";
import type { AssistantMessage } from "./types";

/** Hook callback input for tool execution hooks. */
interface ToolInput {
  tool: string;
  sessionID: string;
  callID: string;
  args: unknown;
}

/** Hook callback output for tool.execute.after. */
interface ToolOutput {
  title: string;
  output: string;
  metadata: unknown;
}

/** Hook callback output for tool.execute.error. */
interface ToolErrorOutput {
  error: Error;
  result?: { title: string; output: string; metadata: unknown };
}

/** Hook callback input for chat.message. */
interface ChatMessageInput {
  sessionID: string;
  agent?: string;
  model?: { providerID: string; modelID: string };
  messageID?: string;
}

/** Hook callback output for chat.message. */
interface ChatMessageOutput {
  message: unknown;
  parts: Array<{ type: string; [key: string]: unknown }>;
}

/** Hook callback input for permission.ask. */
interface PermissionAskInput {
  id: string;
  type: string;
  callID?: string;
  pattern?: string | string[];
  metadata?: Record<string, unknown>;
}

/** Session error shape from session.error event. */
interface SessionErrorData {
  name: string;
  data?: { message?: string };
}

/** File diff shape from session.diff event. */
interface FileDiff {
  file: string;
  additions: number;
  deletions: number;
}

/** Message info shape from message.updated event. */
interface MessageInfo {
  role: string;
  time?: { created: number; completed?: number };
  [key: string]: unknown;
}

/** Discriminated union for plugin events. */
type PluginEvent =
  | { type: "session.created"; properties: { info: { id: string; [key: string]: unknown } } }
  | { type: "session.error"; properties: { error?: SessionErrorData } }
  | { type: "session.diff"; properties: { diff: FileDiff[] } }
  | { type: "session.idle"; properties: Record<string, unknown> }
  | { type: "message.updated"; properties: { info: MessageInfo } }
  | { type: "permission.replied"; properties: { permissionID: string; response: string } };

/** 10-minute orphan TTL for toolStartTimes map (matches tools.ts ORPHAN_TTL_MS) */
const ORPHAN_TTL_MS = 600_000;

function sweepToolStartTimes(map: Map<string, number>, now: number): void {
  for (const [callID, timestamp] of map) {
    if (now - timestamp > ORPHAN_TTL_MS) {
      map.delete(callID);
    }
  }
}

export const OtelMetricsPlugin: Plugin = async (_ctx) => {
  const config = resolveConfig();
  const { meterProvider, loggerProvider, exporterType } =
    await initPipeline(config);

  // Initialize all modules
  initSession(meterProvider);
  initTokenMetrics(meterProvider);
  initLoc(meterProvider);
  initEdits(meterProvider);
  initActiveTime(meterProvider);
  initTools();
  initPermissions(loggerProvider);
  initApiEvents(loggerProvider);
  initSessionError(loggerProvider);

  // Track tool start times for active time intervals
  const toolStartTimes = new Map<string, number>();

  // Register session reset for toolStartTimes in index scope
  onSessionReset(() => {
    toolStartTimes.clear();
  });

  // Register shutdown handlers (once-only guard to prevent double flush)
  let shutdownCalled = false;
  const shutdownOnce = async () => {
    if (shutdownCalled) return;
    shutdownCalled = true;
    await gracefulShutdown(meterProvider, loggerProvider);
  };
  process.on("beforeExit", shutdownOnce);
  process.on("SIGINT", shutdownOnce);
  process.on("SIGTERM", shutdownOnce);

  return {
    "tool.execute.before": async (input: ToolInput, output: { args: unknown }) => {
      try {
        if (!isSessionActive()) return;
        toolStartTimes.set(input.callID, Date.now());
        handleToolBefore(input, output);
      } catch (err) {
        console.warn("[otel-plugin] Error in tool.execute.before:", err);
      }
    },

    "tool.execute.after": async (input: ToolInput, output: ToolOutput) => {
      try {
        if (!isSessionActive()) return;
        handleToolAfter(loggerProvider, config, input, output);
        const now = Date.now();
        sweepToolStartTimes(toolStartTimes, now);
        const startTime = toolStartTimes.get(input.callID);
        if (startTime !== undefined) {
          addToolInterval(startTime, now);
          toolStartTimes.delete(input.callID);
        }
      } catch (err) {
        console.warn("[otel-plugin] Error in tool.execute.after:", err);
      }
    },

    "tool.execute.error": async (input: ToolInput, output: ToolErrorOutput) => {
      try {
        if (!isSessionActive()) return;
        handleToolError(loggerProvider, config, input, output);
        const now = Date.now();
        sweepToolStartTimes(toolStartTimes, now);
        const startTime = toolStartTimes.get(input.callID);
        if (startTime !== undefined) {
          addToolInterval(startTime, now);
          toolStartTimes.delete(input.callID);
        }
      } catch (err) {
        console.warn("[otel-plugin] Error in tool.execute.error:", err);
      }
    },

    "chat.message": async (input: ChatMessageInput, output: ChatMessageOutput) => {
      try {
        handleChatMessage(loggerProvider, config, input, output);
      } catch (err) {
        console.warn("[otel-plugin] Error in chat.message:", err);
      }
    },

    "permission.ask": async (input: PermissionAskInput, _output: unknown) => {
      try {
        handlePermissionAsk(input);
      } catch (err) {
        console.warn("[otel-plugin] Error in permission.ask:", err);
      }
    },

    event: async ({ event }: { event: PluginEvent }) => {
      try {
        switch (event.type) {
          case "session.created": {
            const session = event.properties.info;
            handleSessionCreated(session.id, getStandardAttributes());

            // Emit plugin.initialized event
            const logger = loggerProvider.getLogger(METER_NAME);
            logger.emit({
              severityNumber: SeverityNumber.INFO,
              body: "opencode.plugin.initialized",
              attributes: {
                ...getStandardAttributes(),
                exporter_type: exporterType,
                plugin_version: getAppVersion(),
                endpoint: config.endpoint,
              },
            });
            break;
          }

          case "session.error": {
            const error = event.properties.error;
            if (error) {
              handleSessionError({
                message: error.data?.message ?? error.name ?? "Unknown error",
                type: error.name,
              });
            }
            break;
          }

          case "session.diff": {
            handleSessionDiff(event.properties.diff);
            break;
          }

          case "session.idle": {
            // Active time compaction is handled by the observable counter callback
            break;
          }

          case "message.updated": {
            const msg = event.properties.info;
            if (msg.role === "assistant") {
              const assistantMsg = msg as unknown as AssistantMessage;
              processTokenMetrics(assistantMsg);
              emitApiEvents(assistantMsg);
              if (msg.time?.completed && msg.time?.created != null) {
                addLlmInterval(msg.time.created, msg.time.completed);
              }
            }
            break;
          }

          case "permission.replied": {
            const result = handlePermissionReplied(
              event.properties.permissionID,
              event.properties.response,
            );
            if (result) {
              if (result.record.callID) {
                recordPermissionDecision(
                  result.record.callID,
                  result.decision,
                  "user",
                );
              }
              handleEditDecision(
                result.record.type,
                result.decision,
                result.record.pattern,
                result.record.metadata,
              );
            }
            break;
          }
        }
      } catch (err) {
        console.warn("[otel-plugin] Error in event handler:", err);
      }
    },
  } as Record<string, (...args: unknown[]) => Promise<void>>;
};

export default OtelMetricsPlugin;
