import { SeverityNumber } from "@opentelemetry/api-logs";
import type { LoggerProvider } from "@opentelemetry/sdk-logs";
import type { Config } from "../config";
import { getStandardAttributes, setPromptId } from "../attributes";
import { isSessionActive } from "../session";
import { METER_NAME } from "../pipeline";

const PROMPT_MAX_LEN = 65_536;

interface TextPart {
  type: "text";
  text: string;
}

interface Part {
  type: string;
  [key: string]: unknown;
}

export function handleChatMessage(
  loggerProvider: LoggerProvider,
  config: Config,
  input: {
    sessionID: string;
    agent?: string;
    model?: { providerID: string; modelID: string };
    messageID?: string;
  },
  output: {
    message: any;
    parts: Part[];
  },
): void {
  if (!isSessionActive()) return;

  if (input.messageID) {
    setPromptId(input.messageID);
  }

  const textParts = output.parts.filter(
    (p): p is TextPart => p.type === "text" && typeof (p as any).text === "string",
  );

  const fullText = textParts.map((p) => p.text).join("");
  const promptLength = fullText.length;

  const attrs: Record<string, string | number> = {
    ...getStandardAttributes(),
    prompt_length: promptLength,
  };

  if (config.logUserPrompts) {
    if (fullText.length > PROMPT_MAX_LEN) {
      attrs.prompt = fullText.substring(0, PROMPT_MAX_LEN) + "...[truncated]";
    } else {
      attrs.prompt = fullText;
    }
  }

  const logger = loggerProvider.getLogger(METER_NAME);
  logger.emit({
    severityNumber: SeverityNumber.INFO,
    body: "opencode.user_prompt",
    attributes: attrs,
  });
}
