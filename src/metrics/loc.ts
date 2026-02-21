import type { Counter } from "@opentelemetry/api";
import type { MeterProvider } from "@opentelemetry/sdk-metrics";
import { METER_NAME } from "../pipeline";
import { getStandardAttributes } from "../attributes";
import { isSessionActive } from "../session";

let locCounter: Counter | null = null;

export function initLoc(meterProvider: MeterProvider): void {
  const meter = meterProvider.getMeter(METER_NAME);
  locCounter = meter.createCounter("opencode.lines_of_code.count", {
    description: "Lines of code changed",
    unit: "count",
  });
}

interface FileDiff {
  file: string;
  additions?: number;
  deletions?: number;
}

function safeNumber(value: unknown): number {
  if (value === undefined || value === null) return 0;
  const num = Number(value);
  if (isNaN(num)) return 0;
  return num;
}

export function handleSessionDiff(diff: FileDiff[]): void {
  if (!diff || diff.length === 0) return;
  if (!isSessionActive()) return;
  if (!locCounter) return;

  let totalAdded = 0;
  let totalRemoved = 0;

  for (const file of diff) {
    totalAdded += safeNumber(file.additions);
    totalRemoved += safeNumber(file.deletions);
  }

  const attrs = getStandardAttributes();

  locCounter.add(totalAdded, { ...attrs, type: "added" });
  locCounter.add(totalRemoved, { ...attrs, type: "removed" });
}

export function _resetForTest(): void {
  locCounter = null;
}
