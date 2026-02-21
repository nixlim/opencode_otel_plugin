import { describe, expect, test, beforeAll, beforeEach, afterAll, mock } from "bun:test";
import {
  MeterProvider,
  PeriodicExportingMetricReader,
  InMemoryMetricExporter,
  AggregationTemporality,
} from "@opentelemetry/sdk-metrics";
import {
  LoggerProvider,
  SimpleLogRecordProcessor,
  InMemoryLogRecordExporter,
} from "@opentelemetry/sdk-logs";
import { Resource } from "@opentelemetry/resources";
import { createMockOtlpServer, type MockOtlpServer } from "../helpers/mock-otlp-server";

// Module imports for direct testing with in-memory exporters
import { initSession, handleSessionCreated, _resetForTest as resetSession } from "../../src/session";
import { _resetForTest as resetAttributes } from "../../src/attributes";
import { initTokenMetrics, processTokenMetrics, _resetForTest as resetTokens } from "../../src/metrics/tokens";
import { initLoc, handleSessionDiff, _resetForTest as resetLoc } from "../../src/metrics/loc";
import { initEdits, handleEditDecision, _resetForTest as resetEdits } from "../../src/metrics/edits";
import { initActiveTime, addToolInterval, addLlmInterval, resetIntervals, getActiveTimeSeconds } from "../../src/metrics/active-time";
import { handleToolBefore, handleToolAfter, handleToolError, _resetForTest as resetTools } from "../../src/events/tools";
import { handleChatMessage } from "../../src/events/prompts";
import { initPermissions, handlePermissionAsk, handlePermissionReplied, _resetForTest as resetPermissions } from "../../src/events/permissions";
import { initApiEvents, emitApiEvents, _resetForTest as resetApi } from "../../src/events/api";
import { initSessionError, handleSessionError, _resetForTest as resetSessionError } from "../../src/events/session-error";
import { METER_NAME } from "../../src/pipeline";
import { resolveConfig, type Config } from "../../src/config";

function resetAllModules() {
  resetSession();
  resetAttributes();
  resetTools();
  resetPermissions();
  resetTokens();
  resetLoc();
  resetEdits();
  resetIntervals();
  resetApi();
  resetSessionError();
}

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

function createInMemoryPipeline(exportIntervalMs: number = 100) {
  const resource = new Resource({ "service.name": "opencode-test" });

  const metricExporter = new InMemoryMetricExporter(
    AggregationTemporality.CUMULATIVE,
  );
  const metricReader = new PeriodicExportingMetricReader({
    exporter: metricExporter,
    exportIntervalMillis: exportIntervalMs,
  });
  const meterProvider = new MeterProvider({
    resource,
    readers: [metricReader],
  });

  const logExporter = new InMemoryLogRecordExporter();
  const logProcessor = new SimpleLogRecordProcessor(logExporter);
  const loggerProvider = new LoggerProvider({ resource });
  loggerProvider.addLogRecordProcessor(logProcessor);

  return { meterProvider, loggerProvider, metricExporter, logExporter };
}

// ========================================================================
// Transport Tests (using mock OTLP server)
// ========================================================================

describe("Integration: Transport", () => {
  let server: MockOtlpServer;

  beforeAll(async () => {
    server = await createMockOtlpServer();
  });

  afterAll(() => {
    server.stop();
  });

  test("SDK initialization: session.created triggers metric arrival at mock server", { timeout: 30000 }, async () => {
    resetAllModules();

    // Configure plugin to use mock server with HTTP and fast export interval
    process.env.OTEL_EXPORTER_OTLP_PROTOCOL = "http";
    process.env.OTEL_EXPORTER_OTLP_ENDPOINT = server.url;
    process.env.OTEL_METRIC_EXPORT_INTERVAL = "500";
    process.env.OTEL_LOGS_EXPORT_INTERVAL = "500";

    const { OtelMetricsPlugin } = await import("../../src/index");

    const hooks = await OtelMetricsPlugin({
      client: {} as any,
      project: { id: "proj-1", worktree: "/tmp" } as any,
      directory: "/tmp",
      worktree: "/tmp",
      $: {} as any,
      serverUrl: new URL("http://localhost:4096"),
    });

    // Fire session.created
    await (hooks as any).event({
      event: {
        type: "session.created",
        properties: {
          info: {
            id: "integration-sess-1",
            projectID: "proj-1",
            directory: "/tmp",
            title: "Integration Test",
            version: "1.0.0",
            time: { created: Date.now(), updated: Date.now() },
          },
        },
      },
    });

    // Wait for at least one request to arrive (metric or log)
    await server.waitForRequests(1, 15000);
    expect(server.requests.length).toBeGreaterThanOrEqual(1);
  });

  test("silent failure: plugin initializes without errors when no OTLP receiver is running", { timeout: 30000 }, async () => {
    resetAllModules();

    process.env.OTEL_EXPORTER_OTLP_PROTOCOL = "http";
    process.env.OTEL_EXPORTER_OTLP_ENDPOINT = "http://localhost:19999"; // non-existent

    const { OtelMetricsPlugin } = await import("../../src/index");

    // Should not throw
    const hooks = await OtelMetricsPlugin({
      client: {} as any,
      project: { id: "proj-1", worktree: "/tmp" } as any,
      directory: "/tmp",
      worktree: "/tmp",
      $: {} as any,
      serverUrl: new URL("http://localhost:4096"),
    });

    expect(hooks).toBeDefined();
    expect(typeof (hooks as any).event).toBe("function");

    // Fire session.created - should not throw
    await (hooks as any).event({
      event: {
        type: "session.created",
        properties: {
          info: {
            id: "no-receiver-sess",
            projectID: "proj-1",
            directory: "/tmp",
            title: "No Receiver Test",
            version: "1.0.0",
            time: { created: Date.now(), updated: Date.now() },
          },
        },
      },
    });
  });
});

// ========================================================================
// Content Tests (using in-memory exporters)
// ========================================================================

describe("Integration: Metrics Content", () => {
  let meterProvider: MeterProvider;
  let loggerProvider: LoggerProvider;
  let metricExporter: InMemoryMetricExporter;
  let logExporter: InMemoryLogRecordExporter;

  beforeEach(() => {
    resetAllModules();
    const pipeline = createInMemoryPipeline();
    meterProvider = pipeline.meterProvider;
    loggerProvider = pipeline.loggerProvider;
    metricExporter = pipeline.metricExporter;
    logExporter = pipeline.logExporter;

    // Initialize all modules
    initSession(meterProvider);
    initTokenMetrics(meterProvider);
    initLoc(meterProvider);
    initEdits(meterProvider);
    initActiveTime(meterProvider);
    initPermissions(loggerProvider);
    initApiEvents(loggerProvider);
    initSessionError(loggerProvider);
  });

  test("token/cost metrics arrive with correct names and attributes", async () => {
    handleSessionCreated("metric-sess-1", {});

    processTokenMetrics({
      id: "msg-1",
      role: "assistant",
      modelID: "claude-opus-4-6",
      cost: 0.05,
      tokens: {
        input: 1000,
        output: 500,
        reasoning: 200,
        cache: { read: 300, write: 50 },
      },
      time: { created: Date.now() - 2000, completed: Date.now() },
    });

    await meterProvider.forceFlush();

    const metrics = metricExporter.getMetrics();
    expect(metrics.length).toBeGreaterThanOrEqual(1);

    // Find token.usage metric
    const scopeMetrics = metrics.flatMap((rm) => rm.scopeMetrics);
    const allMetrics = scopeMetrics.flatMap((sm) => sm.metrics);
    const tokenMetric = allMetrics.find(
      (m) => m.descriptor.name === "opencode.token.usage",
    );
    expect(tokenMetric).toBeDefined();

    // Find cost.usage metric
    const costMetric = allMetrics.find(
      (m) => m.descriptor.name === "opencode.cost.usage",
    );
    expect(costMetric).toBeDefined();

    // Verify token data points exist
    const tokenDataPoints = tokenMetric!.dataPoints;
    expect(tokenDataPoints.length).toBeGreaterThanOrEqual(4); // input, output, cacheRead, cacheCreation, reasoning

    // Verify attributes on a data point
    const inputPoint = tokenDataPoints.find(
      (dp: any) => dp.attributes.type === "input",
    );
    expect(inputPoint).toBeDefined();
    expect((inputPoint as any).value).toBe(1000);
  });

  test("LOC metrics arrive with correct names", async () => {
    handleSessionCreated("loc-sess-1", {});

    handleSessionDiff([
      { file: "main.ts", additions: 15, deletions: 3 },
      { file: "test.ts", additions: 5, deletions: 0 },
    ]);

    await meterProvider.forceFlush();

    const metrics = metricExporter.getMetrics();
    const allMetrics = metrics
      .flatMap((rm) => rm.scopeMetrics)
      .flatMap((sm) => sm.metrics);
    const locMetric = allMetrics.find(
      (m) => m.descriptor.name === "opencode.lines_of_code.count",
    );
    expect(locMetric).toBeDefined();

    const addedPoint = locMetric!.dataPoints.find(
      (dp: any) => dp.attributes.type === "added",
    );
    expect(addedPoint).toBeDefined();
    expect((addedPoint as any).value).toBe(20); // 15 + 5

    const removedPoint = locMetric!.dataPoints.find(
      (dp: any) => dp.attributes.type === "removed",
    );
    expect(removedPoint).toBeDefined();
    expect((removedPoint as any).value).toBe(3);
  });

  test("cumulative emission: running totals correct across 3+ emissions", async () => {
    handleSessionCreated("cumul-sess-1", {});

    // Helper to get latest metric value
    function getLatestMetricValue(name: string, attrFilter: Record<string, string>) {
      const metrics = metricExporter.getMetrics();
      // Take the LAST export (most recent cumulative value)
      const lastExport = metrics[metrics.length - 1];
      if (!lastExport) return undefined;
      const allMetrics = lastExport.scopeMetrics.flatMap((sm) => sm.metrics);
      const metric = allMetrics.find((m) => m.descriptor.name === name);
      if (!metric) return undefined;
      const point = metric.dataPoints.find((dp: any) =>
        Object.entries(attrFilter).every(([k, v]) => dp.attributes[k] === v),
      );
      return (point as any)?.value;
    }

    // Emission 1
    processTokenMetrics({
      id: "msg-c1",
      role: "assistant",
      modelID: "claude-opus-4-6",
      cost: 0.01,
      tokens: { input: 100, output: 50 },
      time: { created: 1000, completed: 2000 },
    });

    await meterProvider.forceFlush();
    expect(getLatestMetricValue("opencode.token.usage", { type: "input" })).toBe(100);

    // Emission 2
    processTokenMetrics({
      id: "msg-c2",
      role: "assistant",
      modelID: "claude-opus-4-6",
      cost: 0.02,
      tokens: { input: 200, output: 100 },
      time: { created: 3000, completed: 4000 },
    });

    await meterProvider.forceFlush();
    expect(getLatestMetricValue("opencode.token.usage", { type: "input" })).toBe(300); // 100 + 200

    // Emission 3
    processTokenMetrics({
      id: "msg-c3",
      role: "assistant",
      modelID: "claude-opus-4-6",
      cost: 0.03,
      tokens: { input: 300, output: 150 },
      time: { created: 5000, completed: 6000 },
    });

    await meterProvider.forceFlush();
    expect(getLatestMetricValue("opencode.token.usage", { type: "input" })).toBe(600); // 100 + 200 + 300
  });

  test("session.count metric emitted after session.created", async () => {
    handleSessionCreated("session-count-1", {});

    await meterProvider.forceFlush();

    const metrics = metricExporter.getMetrics();
    const allMetrics = metrics
      .flatMap((rm) => rm.scopeMetrics)
      .flatMap((sm) => sm.metrics);
    const sessionMetric = allMetrics.find(
      (m) => m.descriptor.name === "opencode.session.count",
    );
    expect(sessionMetric).toBeDefined();
    expect(sessionMetric!.dataPoints.length).toBeGreaterThanOrEqual(1);
    expect((sessionMetric!.dataPoints[0] as any).value).toBe(1);
  });
});

describe("Integration: Events Content", () => {
  let meterProvider: MeterProvider;
  let loggerProvider: LoggerProvider;
  let metricExporter: InMemoryMetricExporter;
  let logExporter: InMemoryLogRecordExporter;
  const config = makeConfig();

  beforeEach(() => {
    resetAllModules();
    const pipeline = createInMemoryPipeline();
    meterProvider = pipeline.meterProvider;
    loggerProvider = pipeline.loggerProvider;
    metricExporter = pipeline.metricExporter;
    logExporter = pipeline.logExporter;

    initSession(meterProvider);
    initTokenMetrics(meterProvider);
    initLoc(meterProvider);
    initEdits(meterProvider);
    initActiveTime(meterProvider);
    initPermissions(loggerProvider);
    initApiEvents(loggerProvider);
    initSessionError(loggerProvider);
  });

  test("tool_result events arrive with correct event names", () => {
    handleSessionCreated("event-sess-1", {});

    handleToolBefore(
      { tool: "Read", sessionID: "s1", callID: "ev-call-1" },
      { args: {} },
    );
    handleToolAfter(
      loggerProvider,
      config,
      { tool: "Read", sessionID: "s1", callID: "ev-call-1", args: {} },
      { title: "Read", output: "ok", metadata: {} },
    );

    const records = logExporter.getFinishedLogRecords();
    const toolRecord = records.find((r) => r.body === "opencode.tool_result");
    expect(toolRecord).toBeDefined();
    expect(toolRecord!.attributes.tool_name).toBe("Read");
    expect(toolRecord!.attributes.success).toBe(true);
  });

  test("user_prompt events arrive with correct event names", () => {
    handleSessionCreated("event-sess-2", {});

    handleChatMessage(
      loggerProvider,
      config,
      { sessionID: "s1", messageID: "msg-1" },
      { message: {}, parts: [{ type: "text", text: "Hello world" }] },
    );

    const records = logExporter.getFinishedLogRecords();
    const promptRecord = records.find(
      (r) => r.body === "opencode.user_prompt",
    );
    expect(promptRecord).toBeDefined();
    expect(promptRecord!.attributes.prompt_length).toBe(11);
  });

  test("api_request events arrive with correct attributes", () => {
    handleSessionCreated("event-sess-3", {});

    emitApiEvents({
      id: "api-msg-1",
      role: "assistant",
      modelID: "claude-opus-4-6",
      providerID: "anthropic",
      cost: 0.05,
      tokens: {
        input: 1000,
        output: 500,
        cache: { read: 200, write: 50 },
      },
      time: { created: 1000, completed: 3500 },
    });

    const records = logExporter.getFinishedLogRecords();
    const apiRecord = records.find((r) => r.body === "opencode.api_request");
    expect(apiRecord).toBeDefined();
    expect(apiRecord!.attributes.model).toBe("claude-opus-4-6");
    expect(apiRecord!.attributes.duration_ms).toBe(2500);
    expect(apiRecord!.attributes.cost_usd).toBe(0.05);
  });

  test("tool_decision events arrive on permission reply", () => {
    handleSessionCreated("event-sess-4", {});

    handlePermissionAsk({
      id: "perm-ev-1",
      type: "write",
      callID: "call-ev-1",
    });

    handlePermissionReplied("perm-ev-1", "allow");

    const records = logExporter.getFinishedLogRecords();
    const decisionRecord = records.find(
      (r) => r.body === "opencode.tool_decision",
    );
    expect(decisionRecord).toBeDefined();
    expect(decisionRecord!.attributes.decision).toBe("accept");
    expect(decisionRecord!.attributes.tool_name).toBe("write");
  });

  test("session_error events arrive with error details", () => {
    handleSessionCreated("event-sess-5", {});

    handleSessionError({
      message: "Provider connection lost",
      type: "connection",
    });

    const records = logExporter.getFinishedLogRecords();
    const errorRecord = records.find(
      (r) => r.body === "opencode.session_error",
    );
    expect(errorRecord).toBeDefined();
    expect(errorRecord!.attributes.error).toBe("Provider connection lost");
    expect(errorRecord!.attributes.error_type).toBe("connection");
  });
});

// ========================================================================
// Transport Fallback Tests (gRPC → HTTP)
// ========================================================================

describe("Integration: Transport Fallback", () => {
  let server: MockOtlpServer;

  beforeAll(async () => {
    server = await createMockOtlpServer();
  });

  afterAll(() => {
    server.stop();
  });

  beforeEach(() => {
    resetAllModules();
    server.reset();
  });

  test("gRPC constructor failure falls back to HTTP and data arrives at server", { timeout: 30000 }, async () => {
    // Mock gRPC modules to throw on constructor (simulates gRPC initialization failure)
    mock.module("@opentelemetry/exporter-metrics-otlp-grpc", () => ({
      OTLPMetricExporter: class {
        constructor() { throw new Error("gRPC init failed"); }
      },
    }));
    mock.module("@opentelemetry/exporter-logs-otlp-grpc", () => ({
      OTLPLogExporter: class {
        constructor() { throw new Error("gRPC init failed"); }
      },
    }));

    // Use initPipeline directly with grpc protocol, pointing to mock HTTP server
    const { initPipeline } = await import("../../src/pipeline");
    const config = makeConfig({
      protocol: "grpc",
      endpoint: `localhost:${server.port}`,
      metricInterval: 500,
      logInterval: 500,
    });

    const pipeline = await initPipeline(config);

    // Should have fallen back to HTTP
    expect(pipeline.exporterType).toBe("http");

    // Initialize session and send metrics to verify data delivery
    initSession(pipeline.meterProvider);
    handleSessionCreated("fallback-test-session", {});

    // Force flush to export buffered data
    await pipeline.meterProvider.forceFlush();
    await pipeline.loggerProvider.forceFlush();

    // Wait for at least one request to arrive at mock HTTP server
    await server.waitForRequests(1, 15000);
    expect(server.requests.length).toBeGreaterThanOrEqual(1);

    await pipeline.meterProvider.shutdown();
    await pipeline.loggerProvider.shutdown();
  });

  test("explicit HTTP protocol sends data directly without gRPC attempt", { timeout: 30000 }, async () => {
    const { initPipeline } = await import("../../src/pipeline");
    const config = makeConfig({
      protocol: "http",
      endpoint: `localhost:${server.port}`,
      metricInterval: 500,
      logInterval: 500,
    });

    const pipeline = await initPipeline(config);
    expect(pipeline.exporterType).toBe("http");

    initSession(pipeline.meterProvider);
    handleSessionCreated("http-direct-test", {});

    await pipeline.meterProvider.forceFlush();
    await pipeline.loggerProvider.forceFlush();

    await server.waitForRequests(1, 15000);
    expect(server.requests.length).toBeGreaterThanOrEqual(1);

    await pipeline.meterProvider.shutdown();
    await pipeline.loggerProvider.shutdown();
  });
});

describe("Integration: Graceful Shutdown", () => {
  test("forceFlush exports buffered telemetry", async () => {
    resetAllModules();

    const { meterProvider, loggerProvider, metricExporter, logExporter } =
      createInMemoryPipeline(60000); // long interval to ensure data is buffered

    initSession(meterProvider);
    initTokenMetrics(meterProvider);
    initApiEvents(loggerProvider);

    handleSessionCreated("shutdown-sess-1", {});

    processTokenMetrics({
      id: "shutdown-msg-1",
      role: "assistant",
      modelID: "claude-opus-4-6",
      cost: 0.01,
      tokens: { input: 100, output: 50 },
      time: { created: 1000, completed: 2000 },
    });

    emitApiEvents({
      id: "shutdown-msg-1",
      role: "assistant",
      modelID: "claude-opus-4-6",
      cost: 0.01,
      tokens: { input: 100, output: 50 },
      time: { created: 1000, completed: 2000 },
    });

    // Before flush, metrics may not be exported yet
    // (long interval means periodic reader hasn't fired)

    // Force flush should export buffered data
    await meterProvider.forceFlush();
    await loggerProvider.forceFlush();

    const metrics = metricExporter.getMetrics();
    expect(metrics.length).toBeGreaterThanOrEqual(1);

    const logRecords = logExporter.getFinishedLogRecords();
    expect(logRecords.length).toBeGreaterThanOrEqual(1);

    const apiRecord = logRecords.find((r) => r.body === "opencode.api_request");
    expect(apiRecord).toBeDefined();
  });
});
