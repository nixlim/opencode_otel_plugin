import {
  MeterProvider,
  PeriodicExportingMetricReader,
} from "@opentelemetry/sdk-metrics";
import type { PushMetricExporter } from "@opentelemetry/sdk-metrics";
import {
  LoggerProvider,
  BatchLogRecordProcessor,
} from "@opentelemetry/sdk-logs";
import type { LogRecordExporter } from "@opentelemetry/sdk-logs";
import { Resource } from "@opentelemetry/resources";
import * as os from "os";
import type { Config } from "./config";

export const METER_NAME = "com.opencode.otel_plugin";

export interface Pipeline {
  meterProvider: MeterProvider;
  loggerProvider: LoggerProvider;
  exporterType: "grpc" | "http";
}

let appVersion = "unknown";
try {
  const pkg = require("../package.json");
  appVersion = pkg.version ?? "unknown";
} catch {
  // package.json not available
}

export function getAppVersion(): string {
  return appVersion;
}

function buildResource(): Resource {
  return new Resource({
    "service.name": "opencode",
    "service.version": appVersion,
    "os.type": os.type().toLowerCase(),
    "os.version": os.release(),
    "host.arch": os.arch(),
  });
}

async function tryGrpcExporters(
  config: Config,
  timeoutMs: number = 5000,
): Promise<{
  metricExporter: PushMetricExporter;
  logExporter: LogRecordExporter;
} | null> {
  return new Promise<{
    metricExporter: PushMetricExporter;
    logExporter: LogRecordExporter;
  } | null>((resolve) => {
    const timer = setTimeout(() => {
      resolve(null);
    }, timeoutMs);

    Promise.all([
      import("@opentelemetry/exporter-metrics-otlp-grpc"),
      import("@opentelemetry/exporter-logs-otlp-grpc"),
    ])
      .then(([metricsGrpc, logsGrpc]) => {
        clearTimeout(timer);
        const endpoint = `http://${config.endpoint}`;
        resolve({
          metricExporter: new metricsGrpc.OTLPMetricExporter({ url: endpoint }),
          logExporter: new logsGrpc.OTLPLogExporter({ url: endpoint }),
        });
      })
      .catch(() => {
        clearTimeout(timer);
        resolve(null);
      });
  });
}

async function createHttpExporters(config: Config): Promise<{
  metricExporter: PushMetricExporter;
  logExporter: LogRecordExporter;
}> {
  const [metricsHttp, logsHttp] = await Promise.all([
    import("@opentelemetry/exporter-metrics-otlp-http"),
    import("@opentelemetry/exporter-logs-otlp-http"),
  ]);

  // HTTP uses port 4318 by default
  let endpoint = config.endpoint;
  if (endpoint === "localhost:4317") {
    endpoint = "localhost:4318";
  }
  const url = `http://${endpoint}`;

  return {
    metricExporter: new metricsHttp.OTLPMetricExporter({ url: `${url}/v1/metrics` }),
    logExporter: new logsHttp.OTLPLogExporter({ url: `${url}/v1/logs` }),
  };
}

export async function initPipeline(config: Config): Promise<Pipeline> {
  const resource = buildResource();

  let exporters: { metricExporter: PushMetricExporter; logExporter: LogRecordExporter };
  let exporterType: "grpc" | "http";

  if (config.protocol === "http") {
    exporters = await createHttpExporters(config);
    exporterType = "http";
  } else {
    // Try gRPC first with timeout, fallback to HTTP
    const grpcResult = await tryGrpcExporters(config);
    if (grpcResult) {
      exporters = grpcResult;
      exporterType = "grpc";
    } else {
      exporters = await createHttpExporters(config);
      exporterType = "http";
    }
  }

  const metricReader = new PeriodicExportingMetricReader({
    exporter: exporters.metricExporter,
    exportIntervalMillis: config.metricInterval,
  });

  const meterProvider = new MeterProvider({
    resource,
    readers: [metricReader],
  });

  const logProcessor = new BatchLogRecordProcessor(exporters.logExporter, {
    scheduledDelayMillis: config.logInterval,
  });

  const loggerProvider = new LoggerProvider({ resource });
  loggerProvider.addLogRecordProcessor(logProcessor);

  return { meterProvider, loggerProvider, exporterType };
}
