import type { Counter } from "@opentelemetry/api";
import type { MeterProvider } from "@opentelemetry/sdk-metrics";
import { METER_NAME } from "../pipeline";
import { getStandardAttributes } from "../attributes";

let editDecisionCounter: Counter | null = null;

export function initEdits(meterProvider: MeterProvider): void {
  const meter = meterProvider.getMeter(METER_NAME);
  editDecisionCounter = meter.createCounter(
    "opencode.code_edit_tool.decision",
    {
      description: "Code edit tool permission decisions",
      unit: "count",
    },
  );
}

function getExtension(filePath: string): string | undefined {
  const lastSlash = filePath.lastIndexOf("/");
  const fileName = lastSlash >= 0 ? filePath.substring(lastSlash + 1) : filePath;
  const dotIndex = fileName.lastIndexOf(".");
  if (dotIndex <= 0 || dotIndex === fileName.length - 1) return undefined;
  return fileName.substring(dotIndex + 1);
}

function extractLanguage(
  pattern?: string | string[],
  metadata?: Record<string, unknown>,
): string | undefined {
  if (pattern) {
    if (typeof pattern === "string") {
      const ext = getExtension(pattern);
      if (ext) return ext;
    } else if (Array.isArray(pattern)) {
      for (const p of pattern) {
        const ext = getExtension(p);
        if (ext) return ext;
      }
    }
  }

  if (metadata && typeof metadata.path === "string") {
    const ext = getExtension(metadata.path);
    if (ext) return ext;
  }

  return undefined;
}

export function handleEditDecision(
  type: string,
  decision: string,
  pattern?: string | string[],
  metadata?: Record<string, unknown>,
): void {
  if (type !== "write" && type !== "edit") return;
  if (!editDecisionCounter) return;

  const attrs: Record<string, string> = {
    ...getStandardAttributes(),
    tool: type,
    decision,
  };

  const language = extractLanguage(pattern, metadata);
  if (language) {
    attrs.language = language;
  }

  editDecisionCounter.add(1, attrs);
}

export function _resetForTest(): void {
  editDecisionCounter = null;
}
