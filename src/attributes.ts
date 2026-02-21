import { getAppVersion } from "./pipeline";
import { getSessionId } from "./session";

let currentModel: string = "unknown";
let currentPromptId: string | undefined;

export function getTerminalType(
  env: Record<string, string | undefined> = process.env,
): string {
  const termProgram = env.TERM_PROGRAM;
  if (!termProgram || termProgram === "") return "unknown";
  return termProgram.toLowerCase();
}

export function updateModel(modelId: string): void {
  currentModel = modelId;
}

export function getModel(): string {
  return currentModel;
}

export function setPromptId(messageId: string): void {
  currentPromptId = messageId;
}

export function getPromptId(): string | undefined {
  return currentPromptId;
}

export function getStandardAttributes(
  env?: Record<string, string | undefined>,
): Record<string, string> {
  const attrs: Record<string, string> = {
    "terminal.type": getTerminalType(env),
    model: currentModel,
    "app.version": getAppVersion(),
  };

  const sessionId = getSessionId();
  if (sessionId) {
    attrs["session.id"] = sessionId;
  }

  if (currentPromptId) {
    attrs["prompt.id"] = currentPromptId;
  }

  return attrs;
}

export function _resetForTest(): void {
  currentModel = "unknown";
  currentPromptId = undefined;
}
