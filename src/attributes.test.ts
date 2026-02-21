import { describe, expect, test, beforeEach } from "bun:test";
import {
  getTerminalType,
  updateModel,
  getModel,
  setPromptId,
  getPromptId,
  getStandardAttributes,
  _resetForTest,
} from "./attributes";
import { handleSessionCreated, _resetForTest as resetSession } from "./session";

describe("attributes", () => {
  beforeEach(() => {
    _resetForTest();
    resetSession();
  });

  describe("getTerminalType", () => {
    test("with TERM_PROGRAM=iTerm2, returns 'iterm2'", () => {
      expect(getTerminalType({ TERM_PROGRAM: "iTerm2" })).toBe("iterm2");
    });

    test("with TERM_PROGRAM=vscode, returns 'vscode'", () => {
      expect(getTerminalType({ TERM_PROGRAM: "vscode" })).toBe("vscode");
    });

    test("with TERM_PROGRAM=WarpTerminal, returns 'warpterminal'", () => {
      expect(getTerminalType({ TERM_PROGRAM: "WarpTerminal" })).toBe(
        "warpterminal",
      );
    });

    test("with TERM_PROGRAM unset, returns 'unknown'", () => {
      expect(getTerminalType({})).toBe("unknown");
    });

    test("with TERM_PROGRAM='', returns 'unknown'", () => {
      expect(getTerminalType({ TERM_PROGRAM: "" })).toBe("unknown");
    });

    test("with TERM_PROGRAM=undefined, returns 'unknown'", () => {
      expect(getTerminalType({ TERM_PROGRAM: undefined })).toBe("unknown");
    });
  });

  describe("model", () => {
    test("default model is 'unknown'", () => {
      expect(getModel()).toBe("unknown");
    });

    test("after updateModel, getModel returns new value", () => {
      updateModel("claude-opus-4-6");
      expect(getModel()).toBe("claude-opus-4-6");
    });

    test("updateModel replaces previous model", () => {
      updateModel("claude-opus-4-6");
      updateModel("claude-sonnet-4-6");
      expect(getModel()).toBe("claude-sonnet-4-6");
    });
  });

  describe("promptId", () => {
    test("default promptId is undefined", () => {
      expect(getPromptId()).toBeUndefined();
    });

    test("after setPromptId, getPromptId returns the value", () => {
      setPromptId("msg-42");
      expect(getPromptId()).toBe("msg-42");
    });

    test("setPromptId replaces previous id", () => {
      setPromptId("msg-42");
      setPromptId("msg-99");
      expect(getPromptId()).toBe("msg-99");
    });
  });

  describe("getStandardAttributes", () => {
    test("returns terminal.type, model, and app.version", () => {
      const attrs = getStandardAttributes({ TERM_PROGRAM: "vscode" });
      expect(attrs["terminal.type"]).toBe("vscode");
      expect(attrs.model).toBe("unknown");
      expect(attrs["app.version"]).toBeDefined();
    });

    test("includes session.id when session is active", () => {
      handleSessionCreated("sess-123", {});
      const attrs = getStandardAttributes({});
      expect(attrs["session.id"]).toBe("sess-123");
    });

    test("does not include session.id before session.created", () => {
      const attrs = getStandardAttributes({});
      expect(attrs["session.id"]).toBeUndefined();
    });

    test("includes prompt.id when set", () => {
      setPromptId("msg-42");
      const attrs = getStandardAttributes({});
      expect(attrs["prompt.id"]).toBe("msg-42");
    });

    test("does not include prompt.id when not set", () => {
      const attrs = getStandardAttributes({});
      expect(attrs["prompt.id"]).toBeUndefined();
    });

    test("reflects updated model", () => {
      updateModel("claude-opus-4-6");
      const attrs = getStandardAttributes({});
      expect(attrs.model).toBe("claude-opus-4-6");
    });
  });
});
