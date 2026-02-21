import { describe, expect, test, afterEach } from "bun:test";
import { initPipeline, getAppVersion, METER_NAME } from "./pipeline";
import { MeterProvider } from "@opentelemetry/sdk-metrics";
import { LoggerProvider } from "@opentelemetry/sdk-logs";
import type { Config } from "./config";

function makeConfig(overrides?: Partial<Config>): Config {
  return {
    endpoint: "localhost:4317",
    protocol: "grpc",
    metricInterval: 5000,
    logInterval: 2000,
    logUserPrompts: false,
    logToolDetails: false,
    ...overrides,
  };
}

describe("pipeline", () => {
  let pipeline: Awaited<ReturnType<typeof initPipeline>> | null = null;

  afterEach(async () => {
    if (pipeline) {
      try {
        await pipeline.meterProvider.shutdown();
      } catch {}
      try {
        await pipeline.loggerProvider.shutdown();
      } catch {}
      pipeline = null;
    }
  });

  test("METER_NAME is com.opencode.otel_plugin", () => {
    expect(METER_NAME).toBe("com.opencode.otel_plugin");
  });

  test("getAppVersion returns a version string", () => {
    const version = getAppVersion();
    expect(typeof version).toBe("string");
    expect(version).not.toBe("");
    // Should be either a semver or 'unknown'
    expect(version === "unknown" || /^\d+\.\d+\.\d+/.test(version)).toBe(true);
  });

  test("initPipeline returns MeterProvider and LoggerProvider", async () => {
    const config = makeConfig();
    pipeline = await initPipeline(config);

    expect(pipeline.meterProvider).toBeInstanceOf(MeterProvider);
    expect(pipeline.loggerProvider).toBeInstanceOf(LoggerProvider);
    expect(["grpc", "http"]).toContain(pipeline.exporterType);
  });

  test("initPipeline with http protocol uses http exporter", async () => {
    const config = makeConfig({ protocol: "http" });
    pipeline = await initPipeline(config);

    expect(pipeline.exporterType).toBe("http");
    expect(pipeline.meterProvider).toBeInstanceOf(MeterProvider);
    expect(pipeline.loggerProvider).toBeInstanceOf(LoggerProvider);
  });

  test("pipeline creates a working meter", async () => {
    const config = makeConfig();
    pipeline = await initPipeline(config);

    const meter = pipeline.meterProvider.getMeter(METER_NAME);
    const counter = meter.createCounter("test.counter");
    // Should not throw
    counter.add(1, { "test.attr": "value" });
  });

  test("pipeline creates a working logger", async () => {
    const config = makeConfig();
    pipeline = await initPipeline(config);

    const logger = pipeline.loggerProvider.getLogger(METER_NAME);
    // Should not throw
    logger.emit({ body: "test log record" });
  });

  test("initPipeline with custom metric interval", async () => {
    const config = makeConfig({ metricInterval: 10000 });
    pipeline = await initPipeline(config);
    // Just verify it initializes without error
    expect(pipeline.meterProvider).toBeInstanceOf(MeterProvider);
  });

  test("initPipeline with custom log interval", async () => {
    const config = makeConfig({ logInterval: 5000 });
    pipeline = await initPipeline(config);
    expect(pipeline.loggerProvider).toBeInstanceOf(LoggerProvider);
  });
});
