/**
 * Shared type for assistant messages from the message.updated event.
 * Used by both token metrics (src/metrics/tokens.ts) and
 * API event modules (src/events/api.ts).
 */
export interface AssistantMessage {
  id: string;
  role: "assistant";
  modelID: string;
  providerID?: string;
  cost: number;
  tokens: {
    input: number;
    output: number;
    reasoning?: number | null;
    cache?: { read?: number; write?: number } | null;
  };
  time: { created: number; completed?: number };
  error?: {
    type: string;
    message: string;
    status?: number;
  };
}
