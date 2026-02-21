import { describe, expect, test, beforeEach, spyOn } from "bun:test";
import { resolveConfig } from "./config";

describe("resolveConfig", () => {
  test("returns defaults with no env vars and no plugin config", () => {
    const config = resolveConfig({});
    expect(config.endpoint).toBe("localhost:4317");
    expect(config.protocol).toBe("grpc");
    expect(config.metricInterval).toBe(5000);
    expect(config.logInterval).toBe(2000);
    expect(config.logUserPrompts).toBe(false);
    expect(config.logToolDetails).toBe(false);
  });

  test("reads OTEL_EXPORTER_OTLP_ENDPOINT", () => {
    const config = resolveConfig({
      OTEL_EXPORTER_OTLP_ENDPOINT: "http://localhost:9317",
    });
    expect(config.endpoint).toBe("localhost:9317");
  });

  test("plugin config endpoint overrides env var endpoint", () => {
    const config = resolveConfig(
      { OTEL_EXPORTER_OTLP_ENDPOINT: "http://localhost:9317" },
      { endpoint: "http://collector.example.com:4317" },
    );
    expect(config.endpoint).toBe("collector.example.com:4317");
  });

  test("invalid endpoint falls back to default with warning", () => {
    const warnSpy = spyOn(console, "warn").mockImplementation(() => {});
    const config = resolveConfig({
      OTEL_EXPORTER_OTLP_ENDPOINT: "not-a-url:abc",
    });
    expect(config.endpoint).toBe("localhost:4317");
    expect(warnSpy).toHaveBeenCalled();
    warnSpy.mockRestore();
  });

  test("OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf returns protocol=http", () => {
    const config = resolveConfig({
      OTEL_EXPORTER_OTLP_PROTOCOL: "http/protobuf",
    });
    expect(config.protocol).toBe("http");
  });

  test("OTEL_EXPORTER_OTLP_PROTOCOL=grpc returns protocol=grpc", () => {
    const config = resolveConfig({
      OTEL_EXPORTER_OTLP_PROTOCOL: "grpc",
    });
    expect(config.protocol).toBe("grpc");
  });

  test("OTEL_METRIC_EXPORT_INTERVAL=10000 returns metricInterval=10000", () => {
    const config = resolveConfig({
      OTEL_METRIC_EXPORT_INTERVAL: "10000",
    });
    expect(config.metricInterval).toBe(10000);
  });

  test("OTEL_LOGS_EXPORT_INTERVAL=3000 returns logInterval=3000", () => {
    const config = resolveConfig({
      OTEL_LOGS_EXPORT_INTERVAL: "3000",
    });
    expect(config.logInterval).toBe(3000);
  });

  test("OTEL_LOG_USER_PROMPTS=1 returns logUserPrompts=true", () => {
    const config = resolveConfig({
      OTEL_LOG_USER_PROMPTS: "1",
    });
    expect(config.logUserPrompts).toBe(true);
  });

  test("OTEL_LOG_TOOL_DETAILS=1 returns logToolDetails=true", () => {
    const config = resolveConfig({
      OTEL_LOG_TOOL_DETAILS: "1",
    });
    expect(config.logToolDetails).toBe(true);
  });

  test("OTEL_LOG_USER_PROMPTS=0 returns logUserPrompts=false", () => {
    const config = resolveConfig({
      OTEL_LOG_USER_PROMPTS: "0",
    });
    expect(config.logUserPrompts).toBe(false);
  });

  test("plugin config overrides all env vars", () => {
    const config = resolveConfig(
      {
        OTEL_EXPORTER_OTLP_ENDPOINT: "http://env-host:4317",
        OTEL_EXPORTER_OTLP_PROTOCOL: "grpc",
      },
      {
        endpoint: "http://plugin-host:9317",
        protocol: "http/protobuf",
      },
    );
    expect(config.endpoint).toBe("plugin-host:9317");
    expect(config.protocol).toBe("http");
  });

  test("endpoint without protocol prefix is accepted", () => {
    const config = resolveConfig({
      OTEL_EXPORTER_OTLP_ENDPOINT: "myhost:4317",
    });
    expect(config.endpoint).toBe("myhost:4317");
  });

  test("invalid metricInterval is ignored", () => {
    const config = resolveConfig({
      OTEL_METRIC_EXPORT_INTERVAL: "not-a-number",
    });
    expect(config.metricInterval).toBe(5000);
  });

  test("negative metricInterval is ignored", () => {
    const config = resolveConfig({
      OTEL_METRIC_EXPORT_INTERVAL: "-100",
    });
    expect(config.metricInterval).toBe(5000);
  });
});
