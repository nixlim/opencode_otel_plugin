import { describe, expect, test, mock, spyOn } from "bun:test";
import { gracefulShutdown } from "./shutdown";

describe("gracefulShutdown", () => {
  test("calls forceFlush on meter provider", async () => {
    const meterProvider = {
      forceFlush: mock(() => Promise.resolve()),
    };
    const loggerProvider = {
      forceFlush: mock(() => Promise.resolve()),
    };

    await gracefulShutdown(meterProvider as any, loggerProvider as any);
    expect(meterProvider.forceFlush).toHaveBeenCalledTimes(1);
  });

  test("calls forceFlush on logger provider", async () => {
    const meterProvider = {
      forceFlush: mock(() => Promise.resolve()),
    };
    const loggerProvider = {
      forceFlush: mock(() => Promise.resolve()),
    };

    await gracefulShutdown(meterProvider as any, loggerProvider as any);
    expect(loggerProvider.forceFlush).toHaveBeenCalledTimes(1);
  });

  test("catches and logs meter provider forceFlush error", async () => {
    const warnSpy = spyOn(console, "warn").mockImplementation(() => {});
    const meterProvider = {
      forceFlush: mock(() => Promise.reject(new Error("flush failed"))),
    };
    const loggerProvider = {
      forceFlush: mock(() => Promise.resolve()),
    };

    await gracefulShutdown(meterProvider as any, loggerProvider as any);
    expect(warnSpy).toHaveBeenCalled();
    // logger should still be flushed
    expect(loggerProvider.forceFlush).toHaveBeenCalledTimes(1);
    warnSpy.mockRestore();
  });

  test("catches and logs logger provider forceFlush error", async () => {
    const warnSpy = spyOn(console, "warn").mockImplementation(() => {});
    const meterProvider = {
      forceFlush: mock(() => Promise.resolve()),
    };
    const loggerProvider = {
      forceFlush: mock(() => Promise.reject(new Error("flush failed"))),
    };

    await gracefulShutdown(meterProvider as any, loggerProvider as any);
    expect(warnSpy).toHaveBeenCalled();
    warnSpy.mockRestore();
  });

  test("handles null providers gracefully", async () => {
    await expect(gracefulShutdown(null, null)).resolves.toBeUndefined();
  });

  test("handles null meter provider", async () => {
    const loggerProvider = {
      forceFlush: mock(() => Promise.resolve()),
    };
    await gracefulShutdown(null, loggerProvider as any);
    expect(loggerProvider.forceFlush).toHaveBeenCalledTimes(1);
  });

  test("handles null logger provider", async () => {
    const meterProvider = {
      forceFlush: mock(() => Promise.resolve()),
    };
    await gracefulShutdown(meterProvider as any, null);
    expect(meterProvider.forceFlush).toHaveBeenCalledTimes(1);
  });
});
