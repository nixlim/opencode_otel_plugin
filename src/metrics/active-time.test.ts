import { describe, expect, test, beforeEach } from "bun:test";
import {
  addToolInterval,
  addLlmInterval,
  getActiveTimeSeconds,
  compactIntervals,
  resetIntervals,
  initActiveTime,
} from "./active-time";
import {
  handleSessionCreated,
  _resetForTest as resetSession,
} from "../session";
import { MeterProvider } from "@opentelemetry/sdk-metrics";

describe("active-time", () => {
  beforeEach(() => {
    resetSession();
    resetIntervals();
    handleSessionCreated("test-session", {});
  });

  test("no activity returns 0.0 seconds", () => {
    expect(getActiveTimeSeconds()).toBe(0.0);
  });

  test("single tool interval returns correct seconds", () => {
    addToolInterval(1000, 2000);
    expect(getActiveTimeSeconds()).toBe(1.0);
  });

  test("single LLM interval returns correct seconds", () => {
    addLlmInterval(1000, 3500);
    expect(getActiveTimeSeconds()).toBe(2.5);
  });

  test("non-overlapping tool and LLM intervals are summed", () => {
    // Tool T=1000-1500 (500ms) + LLM T=2000-4500 (2500ms) = 3.0s
    addToolInterval(1000, 1500);
    addLlmInterval(2000, 4500);
    expect(getActiveTimeSeconds()).toBe(3.0);
  });

  test("overlapping intervals are merged (union, not sum)", () => {
    // Tool T=1000-3000 + LLM T=2000-4000 → merged [1000-4000] = 3.0s
    addToolInterval(1000, 3000);
    addLlmInterval(2000, 4000);
    expect(getActiveTimeSeconds()).toBe(3.0);
  });

  test("fully overlapping identical intervals count once", () => {
    // Tool T=1000-2000 + LLM T=1000-2000 → 1.0s
    addToolInterval(1000, 2000);
    addLlmInterval(1000, 2000);
    expect(getActiveTimeSeconds()).toBe(1.0);
  });

  test("contained interval does not increase total", () => {
    // Tool T=1000-5000 + LLM T=2000-3000 → [1000-5000] = 4.0s
    addToolInterval(1000, 5000);
    addLlmInterval(2000, 3000);
    expect(getActiveTimeSeconds()).toBe(4.0);
  });

  test("multiple non-overlapping intervals sum correctly", () => {
    addToolInterval(1000, 2000); // 1.0s
    addLlmInterval(3000, 4000); // 1.0s
    addToolInterval(5000, 6000); // 1.0s
    expect(getActiveTimeSeconds()).toBe(3.0);
  });

  test("complex mixed overlapping and non-overlapping", () => {
    // [1000-3000] + [2500-4000] → merged [1000-4000] = 3.0s
    // [6000-7000] → 1.0s
    // Total = 4.0s
    addToolInterval(1000, 3000);
    addLlmInterval(2500, 4000);
    addToolInterval(6000, 7000);
    expect(getActiveTimeSeconds()).toBe(4.0);
  });

  test("intervals with end <= start are ignored", () => {
    addToolInterval(2000, 1000); // invalid
    addToolInterval(1000, 1000); // zero-length
    expect(getActiveTimeSeconds()).toBe(0.0);
  });

  test("intervals ignored when no active session", () => {
    resetSession();
    addToolInterval(1000, 2000);
    addLlmInterval(3000, 4000);
    expect(getActiveTimeSeconds()).toBe(0.0);
  });

  describe("compaction", () => {
    test("compactIntervals collapses past intervals into cumulative seconds", () => {
      addToolInterval(1000, 2000); // 1.0s
      addLlmInterval(3000, 5000); // 2.0s
      compactIntervals();
      // After compaction, total should still be 3.0s
      expect(getActiveTimeSeconds()).toBe(3.0);
    });

    test("new intervals after compaction add to cumulative total", () => {
      addToolInterval(1000, 2000); // 1.0s
      compactIntervals();
      addLlmInterval(5000, 7000); // 2.0s
      expect(getActiveTimeSeconds()).toBe(3.0);
    });

    test("compaction merges overlapping intervals before collapsing", () => {
      addToolInterval(1000, 3000);
      addLlmInterval(2000, 4000);
      compactIntervals();
      // Merged [1000-4000] = 3.0s stored as compacted
      expect(getActiveTimeSeconds()).toBe(3.0);
    });

    test("multiple compactions accumulate correctly", () => {
      addToolInterval(1000, 2000); // 1.0s
      compactIntervals();
      addToolInterval(3000, 4000); // 1.0s
      compactIntervals();
      addToolInterval(5000, 6000); // 1.0s
      expect(getActiveTimeSeconds()).toBe(3.0);
    });
  });

  describe("resetIntervals", () => {
    test("resets both intervals and compacted seconds", () => {
      addToolInterval(1000, 2000);
      compactIntervals();
      addToolInterval(3000, 4000);
      resetIntervals();
      expect(getActiveTimeSeconds()).toBe(0.0);
    });
  });

  describe("initActiveTime", () => {
    test("creates observable counter without error", () => {
      const meterProvider = new MeterProvider();
      expect(() => initActiveTime(meterProvider)).not.toThrow();
    });
  });

  describe("interval merging edge cases", () => {
    test("adjacent intervals (end equals next start) are merged", () => {
      addToolInterval(1000, 2000);
      addLlmInterval(2000, 3000);
      // [1000-2000] + [2000-3000] → [1000-3000] = 2.0s
      expect(getActiveTimeSeconds()).toBe(2.0);
    });

    test("many overlapping intervals merge correctly", () => {
      addToolInterval(1000, 2000);
      addLlmInterval(1500, 2500);
      addToolInterval(2000, 3000);
      addLlmInterval(2800, 4000);
      // All overlap → [1000-4000] = 3.0s
      expect(getActiveTimeSeconds()).toBe(3.0);
    });

    test("unsorted intervals are handled correctly", () => {
      addLlmInterval(5000, 6000); // added first, later in time
      addToolInterval(1000, 2000); // added second, earlier in time
      // [1000-2000] + [5000-6000] = 2.0s
      expect(getActiveTimeSeconds()).toBe(2.0);
    });
  });
});
