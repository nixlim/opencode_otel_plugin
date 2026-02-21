import { describe, test, expect, beforeEach, mock } from "bun:test";
import {
  initPermissions,
  handlePermissionAsk,
  handlePermissionReplied,
  getPermissionByCallID,
  mapResponse,
  _resetForTest,
} from "./permissions";
import {
  handleSessionCreated,
  _resetForTest as resetSession,
} from "../session";

function createMockLoggerProvider() {
  const emitted: any[] = [];
  const mockLogger = {
    emit: mock((record: any) => {
      emitted.push(record);
    }),
  };
  const provider = {
    getLogger: mock(() => mockLogger),
  } as any;
  return { provider, mockLogger, emitted };
}

describe("permissions", () => {
  beforeEach(() => {
    _resetForTest();
    resetSession();
  });

  describe("mapResponse", () => {
    test("'allow' maps to 'accept'", () => {
      expect(mapResponse("allow")).toBe("accept");
    });

    test("'deny' maps to 'reject'", () => {
      expect(mapResponse("deny")).toBe("reject");
    });

    test("'maybe' maps to 'unknown'", () => {
      expect(mapResponse("maybe")).toBe("unknown");
    });

    test("'' maps to 'unknown'", () => {
      expect(mapResponse("")).toBe("unknown");
    });
  });

  describe("handlePermissionAsk + handlePermissionReplied", () => {
    test("permission.ask then permission.replied emits tool_decision event", () => {
      const { provider, emitted } = createMockLoggerProvider();
      initPermissions(provider);
      handleSessionCreated("test-session", {});

      handlePermissionAsk({
        id: "perm-1",
        type: "write",
        callID: "call-1",
      });

      const result = handlePermissionReplied("perm-1", "allow");

      expect(result).toBeDefined();
      expect(result!.decision).toBe("accept");
      expect(emitted).toHaveLength(1);
      expect(emitted[0].attributes.tool_name).toBe("write");
      expect(emitted[0].attributes.decision).toBe("accept");
      expect(emitted[0].attributes.source).toBe("user");
    });

    test("response='deny' -> decision=reject", () => {
      const { provider, emitted } = createMockLoggerProvider();
      initPermissions(provider);
      handleSessionCreated("test-session", {});

      handlePermissionAsk({ id: "perm-2", type: "bash" });
      handlePermissionReplied("perm-2", "deny");

      expect(emitted[0].attributes.decision).toBe("reject");
    });

    test("response='maybe' -> decision=unknown", () => {
      const { provider, emitted } = createMockLoggerProvider();
      initPermissions(provider);
      handleSessionCreated("test-session", {});

      handlePermissionAsk({ id: "perm-3", type: "read" });
      handlePermissionReplied("perm-3", "maybe");

      expect(emitted[0].attributes.decision).toBe("unknown");
    });

    test("response='' -> decision=unknown", () => {
      const { provider, emitted } = createMockLoggerProvider();
      initPermissions(provider);
      handleSessionCreated("test-session", {});

      handlePermissionAsk({ id: "perm-4", type: "read" });
      handlePermissionReplied("perm-4", "");

      expect(emitted[0].attributes.decision).toBe("unknown");
    });

    test("unknown permissionID -> no event, no error", () => {
      const { provider, emitted } = createMockLoggerProvider();
      initPermissions(provider);

      const result = handlePermissionReplied("unknown-id", "allow");

      expect(result).toBeUndefined();
      expect(emitted).toHaveLength(0);
    });

    test("permission record stored by callID", () => {
      handleSessionCreated("test-session", {});
      handlePermissionAsk({
        id: "perm-5",
        type: "write",
        callID: "call-5",
      });

      const record = getPermissionByCallID("call-5");
      expect(record).toBeDefined();
      expect(record!.type).toBe("write");
    });

    test("permission without callID does not store by callID", () => {
      handleSessionCreated("test-session", {});
      handlePermissionAsk({
        id: "perm-6",
        type: "read",
      });

      const record = getPermissionByCallID("call-6");
      expect(record).toBeUndefined();
    });

    test("handlePermissionAsk stores pattern and metadata", () => {
      handleSessionCreated("test-session", {});
      handlePermissionAsk({
        id: "perm-7",
        type: "write",
        callID: "call-7",
        pattern: "src/file.ts",
        metadata: { path: "/home/user/file.ts" },
      });

      const record = getPermissionByCallID("call-7");
      expect(record!.pattern).toBe("src/file.ts");
      expect(record!.metadata).toEqual({ path: "/home/user/file.ts" });
    });

    test("handlePermissionReplied returns record and decision", () => {
      const { provider } = createMockLoggerProvider();
      initPermissions(provider);
      handleSessionCreated("test-session", {});

      handlePermissionAsk({
        id: "perm-8",
        type: "edit",
        callID: "call-8",
        pattern: ["src/a.ts"],
      });

      const result = handlePermissionReplied("perm-8", "allow");
      expect(result).toBeDefined();
      expect(result!.record.type).toBe("edit");
      expect(result!.record.pattern).toEqual(["src/a.ts"]);
      expect(result!.decision).toBe("accept");
    });
  });

  describe("pre-session guard", () => {
    test("handlePermissionAsk before session.created is silently ignored", () => {
      // No handleSessionCreated call
      handlePermissionAsk({
        id: "perm-pre",
        type: "write",
        callID: "call-pre",
      });

      const record = getPermissionByCallID("call-pre");
      expect(record).toBeUndefined();

      const result = handlePermissionReplied("perm-pre", "allow");
      expect(result).toBeUndefined();
    });
  });

  describe("without init (no logger)", () => {
    test("handlePermissionReplied returns result but does not emit", () => {
      handleSessionCreated("test-session", {});
      handlePermissionAsk({ id: "perm-9", type: "write" });
      const result = handlePermissionReplied("perm-9", "allow");

      expect(result).toBeDefined();
      expect(result!.decision).toBe("accept");
    });
  });
});
