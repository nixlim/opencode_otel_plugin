import type { Plugin } from "@opencode-ai/plugin";
import { SeverityNumber } from "@opentelemetry/api-logs";
import { resolveConfig } from "./config";
import { initPipeline, getAppVersion, METER_NAME } from "./pipeline";
import { initSession, handleSessionCreated } from "./session";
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
  handleToolBefore,
  handleToolAfter,
  handleToolError,
} from "./events/tools";
import { handleChatMessage } from "./events/prompts";
import {
  initPermissions,
  handlePermissionAsk,
  handlePermissionReplied,
} from "./events/permissions";
import { initApiEvents, emitApiEvents } from "./events/api";
import { initSessionError, handleSessionError } from "./events/session-error";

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
  initPermissions(loggerProvider);
  initApiEvents(loggerProvider);
  initSessionError(loggerProvider);

  // Register shutdown handler
  process.on("beforeExit", async () => {
    await gracefulShutdown(meterProvider, loggerProvider);
  });

  // Track tool start times for active time intervals
  const toolStartTimes = new Map<string, number>();

  return {
    "tool.execute.before": async (input, output) => {
      try {
        toolStartTimes.set(input.callID, Date.now());
        handleToolBefore(input, output);
      } catch (err) {
        console.warn("[otel-plugin] Error in tool.execute.before:", err);
      }
    },

    "tool.execute.after": async (input, output) => {
      try {
        handleToolAfter(loggerProvider, config, input, output);
        const startTime = toolStartTimes.get(input.callID);
        if (startTime !== undefined) {
          addToolInterval(startTime, Date.now());
          toolStartTimes.delete(input.callID);
        }
      } catch (err) {
        console.warn("[otel-plugin] Error in tool.execute.after:", err);
      }
    },

    "tool.execute.error": async (
      input: {
        tool: string;
        sessionID: string;
        callID: string;
        args: any;
      },
      output: {
        error: Error;
        result?: { title: string; output: string; metadata: any };
      },
    ) => {
      try {
        handleToolError(loggerProvider, config, input, output);
        const startTime = toolStartTimes.get(input.callID);
        if (startTime !== undefined) {
          addToolInterval(startTime, Date.now());
          toolStartTimes.delete(input.callID);
        }
      } catch (err) {
        console.warn("[otel-plugin] Error in tool.execute.error:", err);
      }
    },

    "chat.message": async (input, output) => {
      try {
        handleChatMessage(loggerProvider, config, input, output);
      } catch (err) {
        console.warn("[otel-plugin] Error in chat.message:", err);
      }
    },

    "permission.ask": async (input, _output) => {
      try {
        handlePermissionAsk(input);
      } catch (err) {
        console.warn("[otel-plugin] Error in permission.ask:", err);
      }
    },

    event: async ({ event }) => {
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
                message:
                  (error as any).data?.message ?? error.name ?? "Unknown error",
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
              processTokenMetrics(msg as any);
              emitApiEvents(msg as any);
              if (msg.time?.completed) {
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
  } as any;
};

export default OtelMetricsPlugin;
