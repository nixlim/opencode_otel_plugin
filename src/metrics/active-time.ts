import type { MeterProvider } from "@opentelemetry/sdk-metrics";
import { METER_NAME } from "../pipeline";
import { getStandardAttributes } from "../attributes";
import { isSessionActive, onSessionReset } from "../session";

interface Interval {
  start: number;
  end: number;
}

let intervals: Interval[] = [];
let compactedSeconds = 0;

export function addToolInterval(start: number, end: number): void {
  if (!isSessionActive() || end <= start) return;
  intervals.push({ start, end });
}

export function addLlmInterval(start: number, end: number): void {
  if (!isSessionActive() || end <= start) return;
  intervals.push({ start, end });
}

function mergeIntervals(list: Interval[]): Interval[] {
  if (list.length === 0) return [];

  const sorted = list.slice().sort((a, b) => a.start - b.start);
  const merged: Interval[] = [sorted[0]!];

  for (let i = 1; i < sorted.length; i++) {
    const current = sorted[i]!;
    const last = merged[merged.length - 1]!;

    if (current.start <= last.end) {
      last.end = Math.max(last.end, current.end);
    } else {
      merged.push({ start: current.start, end: current.end });
    }
  }

  return merged;
}

function sumDurationSeconds(merged: Interval[]): number {
  let totalMs = 0;
  for (const iv of merged) {
    totalMs += iv.end - iv.start;
  }
  return totalMs / 1000;
}

export function getActiveTimeSeconds(): number {
  const merged = mergeIntervals(intervals);
  return compactedSeconds + sumDurationSeconds(merged);
}

export function compactIntervals(): void {
  const merged = mergeIntervals(intervals);
  compactedSeconds += sumDurationSeconds(merged);
  intervals = [];
}

export function resetIntervals(): void {
  intervals = [];
  compactedSeconds = 0;
}

export function initActiveTime(meterProvider: MeterProvider): void {
  const meter = meterProvider.getMeter(METER_NAME);

  onSessionReset(() => {
    resetIntervals();
  });

  const counter = meter.createObservableCounter("opencode.active_time.total", {
    description: "Cumulative active usage time",
    unit: "seconds",
  });

  counter.addCallback((observableResult) => {
    if (!isSessionActive()) return;
    const seconds = getActiveTimeSeconds();
    observableResult.observe(seconds, getStandardAttributes());
    compactIntervals();
  });
}
