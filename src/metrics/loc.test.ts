import { describe, test, expect, beforeEach, mock } from "bun:test";
import { initLoc, handleSessionDiff, _resetForTest } from "./loc";
import { _resetForTest as resetAttributes } from "../attributes";
import {
  handleSessionCreated,
  _resetForTest as resetSession,
} from "../session";

function createMockMeterProvider() {
  const addCalls: Array<{ value: number; attributes: any }> = [];
  const mockCounter = {
    add: mock((value: number, attributes?: any) => {
      addCalls.push({ value, attributes });
    }),
  };
  const mockMeter = {
    createCounter: mock(() => mockCounter),
  };
  const provider = {
    getMeter: mock(() => mockMeter),
  } as any;
  return { provider, mockCounter, addCalls };
}

describe("loc", () => {
  beforeEach(() => {
    _resetForTest();
    resetAttributes();
    resetSession();
  });

  test("single file diff emits added and removed", () => {
    const { provider, addCalls } = createMockMeterProvider();
    initLoc(provider);
    handleSessionCreated("test-session", {});

    handleSessionDiff([{ file: "main.ts", additions: 15, deletions: 3 }]);

    expect(addCalls).toHaveLength(2);

    const added = addCalls.find((c) => c.attributes.type === "added");
    const removed = addCalls.find((c) => c.attributes.type === "removed");

    expect(added!.value).toBe(15);
    expect(removed!.value).toBe(3);
  });

  test("multiple files sums across all", () => {
    const { provider, addCalls } = createMockMeterProvider();
    initLoc(provider);
    handleSessionCreated("test-session", {});

    handleSessionDiff([
      { file: "a.ts", additions: 10, deletions: 2 },
      { file: "b.ts", additions: 5, deletions: 8 },
    ]);

    const added = addCalls.find((c) => c.attributes.type === "added");
    const removed = addCalls.find((c) => c.attributes.type === "removed");

    expect(added!.value).toBe(15);
    expect(removed!.value).toBe(10);
  });

  test("empty diff -> no metrics", () => {
    const { provider, addCalls } = createMockMeterProvider();
    initLoc(provider);
    handleSessionCreated("test-session", {});

    handleSessionDiff([]);

    expect(addCalls).toHaveLength(0);
  });

  test("additions:undefined -> treated as 0, still emitted", () => {
    const { provider, addCalls } = createMockMeterProvider();
    initLoc(provider);
    handleSessionCreated("test-session", {});

    handleSessionDiff([
      { file: "test.ts", additions: undefined, deletions: 5 },
    ]);

    const added = addCalls.find((c) => c.attributes.type === "added");
    const removed = addCalls.find((c) => c.attributes.type === "removed");

    expect(added).toBeDefined();
    expect(added!.value).toBe(0);
    expect(removed!.value).toBe(5);
  });

  test("deletions:undefined -> treated as 0, still emitted", () => {
    const { provider, addCalls } = createMockMeterProvider();
    initLoc(provider);
    handleSessionCreated("test-session", {});

    handleSessionDiff([
      { file: "test.ts", additions: 10, deletions: undefined },
    ]);

    const added = addCalls.find((c) => c.attributes.type === "added");
    const removed = addCalls.find((c) => c.attributes.type === "removed");

    expect(added!.value).toBe(10);
    expect(removed).toBeDefined();
    expect(removed!.value).toBe(0);
  });

  test("additions:NaN -> treated as 0, still emitted", () => {
    const { provider, addCalls } = createMockMeterProvider();
    initLoc(provider);
    handleSessionCreated("test-session", {});

    handleSessionDiff([
      { file: "test.ts", additions: NaN, deletions: 3 } as any,
    ]);

    const added = addCalls.find((c) => c.attributes.type === "added");
    expect(added).toBeDefined();
    expect(added!.value).toBe(0);
  });

  test("cumulative across diffs", () => {
    const { provider, addCalls } = createMockMeterProvider();
    initLoc(provider);
    handleSessionCreated("test-session", {});

    handleSessionDiff([{ file: "a.ts", additions: 10, deletions: 2 }]);
    handleSessionDiff([{ file: "b.ts", additions: 5, deletions: 3 }]);

    const addedCalls = addCalls.filter((c) => c.attributes.type === "added");
    const removedCalls = addCalls.filter(
      (c) => c.attributes.type === "removed",
    );

    expect(addedCalls).toHaveLength(2);
    expect(addedCalls[0].value).toBe(10);
    expect(addedCalls[1].value).toBe(5);

    expect(removedCalls).toHaveLength(2);
    expect(removedCalls[0].value).toBe(2);
    expect(removedCalls[1].value).toBe(3);
  });

  test("all files with 0 additions and 0 deletions -> zero metrics emitted", () => {
    const { provider, addCalls } = createMockMeterProvider();
    initLoc(provider);
    handleSessionCreated("test-session", {});

    handleSessionDiff([
      { file: "a.ts", additions: 0, deletions: 0 },
      { file: "b.ts", additions: 0, deletions: 0 },
    ]);

    expect(addCalls).toHaveLength(2);
    const added = addCalls.find((c) => c.attributes.type === "added");
    const removed = addCalls.find((c) => c.attributes.type === "removed");
    expect(added!.value).toBe(0);
    expect(removed!.value).toBe(0);
  });

  test("diff before session.created is ignored", () => {
    const { provider, addCalls } = createMockMeterProvider();
    initLoc(provider);
    // No handleSessionCreated call

    handleSessionDiff([{ file: "main.ts", additions: 10, deletions: 5 }]);

    expect(addCalls).toHaveLength(0);
  });

  test("without init, handleSessionDiff does not throw", () => {
    expect(() =>
      handleSessionDiff([{ file: "main.ts", additions: 10, deletions: 5 }]),
    ).not.toThrow();
  });
});
