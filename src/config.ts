export interface Config {
  endpoint: string;
  protocol: "grpc" | "http";
  metricInterval: number;
  logInterval: number;
  logUserPrompts: boolean;
  logToolDetails: boolean;
}

const DEFAULTS: Config = {
  endpoint: "localhost:4317",
  protocol: "grpc",
  metricInterval: 5000,
  logInterval: 2000,
  logUserPrompts: false,
  logToolDetails: false,
};

function isValidEndpoint(endpoint: string): boolean {
  // Accept host:port format or URL format
  // Strip protocol prefix for validation
  const stripped = endpoint.replace(/^https?:\/\//, "");
  // Must have at least a hostname
  if (!stripped || stripped.includes(" ")) return false;
  // Basic hostname:port validation
  const parts = stripped.split(":");
  if (parts.length > 2) return false;
  const host = parts[0]!;
  if (!host) return false;
  if (parts.length === 2) {
    const port = Number(parts[1]);
    if (!Number.isInteger(port) || port < 1 || port > 65535) return false;
  }
  return true;
}

function parseEndpoint(raw: string): string | null {
  const stripped = raw.replace(/^https?:\/\//, "");
  if (!isValidEndpoint(raw)) return null;
  return stripped;
}

function parseProtocol(raw: string): "grpc" | "http" | null {
  const lower = raw.toLowerCase().trim();
  if (lower === "grpc") return "grpc";
  if (lower === "http/protobuf" || lower === "http/json" || lower === "http")
    return "http";
  return null;
}

export function resolveConfig(
  env: Record<string, string | undefined> = process.env,
  pluginConfig?: Record<string, unknown>,
): Config {
  const config = { ...DEFAULTS };

  // Layer 1: env vars
  const envEndpoint = env.OTEL_EXPORTER_OTLP_ENDPOINT;
  if (envEndpoint) {
    const parsed = parseEndpoint(envEndpoint);
    if (parsed) {
      config.endpoint = parsed;
    } else {
      console.warn(
        `[otel-plugin] Invalid OTEL_EXPORTER_OTLP_ENDPOINT: "${envEndpoint}", using default`,
      );
    }
  }

  const envProtocol = env.OTEL_EXPORTER_OTLP_PROTOCOL;
  if (envProtocol) {
    const parsed = parseProtocol(envProtocol);
    if (parsed) config.protocol = parsed;
  }

  const envMetricInterval = env.OTEL_METRIC_EXPORT_INTERVAL;
  if (envMetricInterval) {
    const val = Number(envMetricInterval);
    if (!isNaN(val) && val > 0) config.metricInterval = val;
  }

  const envLogInterval = env.OTEL_LOGS_EXPORT_INTERVAL;
  if (envLogInterval) {
    const val = Number(envLogInterval);
    if (!isNaN(val) && val > 0) config.logInterval = val;
  }

  if (env.OTEL_LOG_USER_PROMPTS === "1") config.logUserPrompts = true;
  if (env.OTEL_LOG_TOOL_DETAILS === "1") config.logToolDetails = true;

  // Layer 2: plugin config overrides env vars
  if (pluginConfig) {
    if (typeof pluginConfig.endpoint === "string") {
      const parsed = parseEndpoint(pluginConfig.endpoint);
      if (parsed) config.endpoint = parsed;
    }
    if (typeof pluginConfig.protocol === "string") {
      const parsed = parseProtocol(pluginConfig.protocol);
      if (parsed) config.protocol = parsed;
    }
    if (typeof pluginConfig.metricInterval === "number" && pluginConfig.metricInterval > 0) {
      config.metricInterval = pluginConfig.metricInterval;
    }
    if (typeof pluginConfig.logInterval === "number" && pluginConfig.logInterval > 0) {
      config.logInterval = pluginConfig.logInterval;
    }
    if (pluginConfig.logUserPrompts === true || pluginConfig.logUserPrompts === "1") {
      config.logUserPrompts = true;
    }
    if (pluginConfig.logToolDetails === true || pluginConfig.logToolDetails === "1") {
      config.logToolDetails = true;
    }
  }

  return config;
}
