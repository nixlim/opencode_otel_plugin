import { describe, test, expect, beforeEach, mock } from "bun:test";
import { initEdits, handleEditDecision, _resetForTest } from "./edits";
import { _resetForTest as resetAttributes } from "../attributes";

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

describe("edits", () => {
  beforeEach(() => {
    _resetForTest();
    resetAttributes();
  });

  describe("type filtering", () => {
    test("type='write', decision=accept -> metric emitted", () => {
      const { provider, addCalls } = createMockMeterProvider();
      initEdits(provider);

      handleEditDecision("write", "accept");

      expect(addCalls).toHaveLength(1);
      expect(addCalls[0].attributes.tool).toBe("write");
      expect(addCalls[0].attributes.decision).toBe("accept");
    });

    test("type='edit', decision=reject -> metric emitted", () => {
      const { provider, addCalls } = createMockMeterProvider();
      initEdits(provider);

      handleEditDecision("edit", "reject");

      expect(addCalls).toHaveLength(1);
      expect(addCalls[0].attributes.tool).toBe("edit");
      expect(addCalls[0].attributes.decision).toBe("reject");
    });

    test("type='bash' -> no metric", () => {
      const { provider, addCalls } = createMockMeterProvider();
      initEdits(provider);

      handleEditDecision("bash", "accept");

      expect(addCalls).toHaveLength(0);
    });

    test("type='read_file' -> no metric", () => {
      const { provider, addCalls } = createMockMeterProvider();
      initEdits(provider);

      handleEditDecision("read_file", "accept");

      expect(addCalls).toHaveLength(0);
    });

    test("type='Write' (uppercase) -> no metric (case-sensitive)", () => {
      const { provider, addCalls } = createMockMeterProvider();
      initEdits(provider);

      handleEditDecision("Write", "accept");

      expect(addCalls).toHaveLength(0);
    });
  });

  describe("language extraction from pattern", () => {
    test("pattern='src/component.tsx' -> language=tsx", () => {
      const { provider, addCalls } = createMockMeterProvider();
      initEdits(provider);

      handleEditDecision("write", "accept", "src/component.tsx");

      expect(addCalls[0].attributes.language).toBe("tsx");
    });

    test("pattern='main.go' -> language=go", () => {
      const { provider, addCalls } = createMockMeterProvider();
      initEdits(provider);

      handleEditDecision("write", "accept", "main.go");

      expect(addCalls[0].attributes.language).toBe("go");
    });

    test("pattern=['src/a.ts', 'src/b.py'] -> language=ts (first with ext)", () => {
      const { provider, addCalls } = createMockMeterProvider();
      initEdits(provider);

      handleEditDecision("write", "accept", ["src/a.ts", "src/b.py"]);

      expect(addCalls[0].attributes.language).toBe("ts");
    });

    test("pattern=['Makefile', 'README'] -> language omitted", () => {
      const { provider, addCalls } = createMockMeterProvider();
      initEdits(provider);

      handleEditDecision("write", "accept", ["Makefile", "README"]);

      expect(addCalls[0].attributes.language).toBeUndefined();
    });

    test("pattern='.gitignore' -> language omitted (dotfile)", () => {
      const { provider, addCalls } = createMockMeterProvider();
      initEdits(provider);

      handleEditDecision("write", "accept", ".gitignore");

      expect(addCalls[0].attributes.language).toBeUndefined();
    });
  });

  describe("language extraction from metadata fallback", () => {
    test("no pattern, metadata.path='/home/user/script.py' -> language=py", () => {
      const { provider, addCalls } = createMockMeterProvider();
      initEdits(provider);

      handleEditDecision("write", "accept", undefined, {
        path: "/home/user/script.py",
      });

      expect(addCalls[0].attributes.language).toBe("py");
    });

    test("no pattern, no metadata.path -> language omitted", () => {
      const { provider, addCalls } = createMockMeterProvider();
      initEdits(provider);

      handleEditDecision("write", "accept");

      expect(addCalls[0].attributes.language).toBeUndefined();
    });

    test("no pattern, metadata without path -> language omitted", () => {
      const { provider, addCalls } = createMockMeterProvider();
      initEdits(provider);

      handleEditDecision("write", "accept", undefined, { key: "value" });

      expect(addCalls[0].attributes.language).toBeUndefined();
    });

    test("pattern with no ext, metadata.path has ext -> uses metadata", () => {
      const { provider, addCalls } = createMockMeterProvider();
      initEdits(provider);

      handleEditDecision("write", "accept", "Makefile", {
        path: "/home/user/app.rs",
      });

      expect(addCalls[0].attributes.language).toBe("rs");
    });
  });

  describe("without init", () => {
    test("handleEditDecision does not throw", () => {
      expect(() => handleEditDecision("write", "accept")).not.toThrow();
    });
  });
});
