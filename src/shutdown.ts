import type { MeterProvider } from "@opentelemetry/sdk-metrics";
import type { LoggerProvider } from "@opentelemetry/sdk-logs";

export async function gracefulShutdown(
  meterProvider: MeterProvider | null,
  loggerProvider: LoggerProvider | null,
): Promise<void> {
  if (meterProvider) {
    try {
      await meterProvider.forceFlush();
    } catch (err) {
      console.warn("[otel-plugin] Error flushing meter provider:", err);
    }
  }

  if (loggerProvider) {
    try {
      await loggerProvider.forceFlush();
    } catch (err) {
      console.warn("[otel-plugin] Error flushing logger provider:", err);
    }
  }
}
