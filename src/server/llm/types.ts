import type { z } from "zod";
import type { Capabilities, Effort, ModelInfo } from "../../shared/types.ts";

export interface ToolCall {
  id: string;
  name: string;
  input: unknown;
}

export interface ToolResult {
  id: string;
  name: string;
  content: string;
  isError?: boolean;
}

export type Turn =
  | { role: "user"; text: string; images?: { mime: string; base64: string }[] }
  | {
      role: "assistant";
      text: string;
      toolCalls: ToolCall[];
      /**
       * The provider's own copy of the turn, including its reasoning. It is sent back unchanged
       * while one task runs, and never saved: later messages are rebuilt from text and tool calls.
       */
      raw?: { from: string; value: unknown };
    }
  | { role: "tool"; results: ToolResult[] };

export interface ToolSpec {
  name: string;
  description: string;
  schema: z.ZodType;
}

export interface LlmRequest {
  system: string;
  turns: Turn[];
  tools?: ToolSpec[];
  /** Ask for data in this shape instead of prose. */
  json?: z.ZodType;
  maxTokens?: number;
  /** The answer may contain a whole tool, so ask for more room where the provider surely allows it. */
  long?: boolean;
  /** Instead of the effort in the settings of the model. */
  effort?: Effort;
  signal?: AbortSignal;
  onText?: (text: string) => void;
  /** Dollars for one answer. null when the price of the model is not known. */
  onCost?: (dollars: number | null) => void;
}

const ROOMY = new Set(["anthropic", "openai", "gemini"]);
export const roomFor = (provider: string, req: LlmRequest): number => req.maxTokens ?? (req.long && ROOMY.has(provider) ? 32_000 : 16_000);

export interface LlmReply {
  text: string;
  toolCalls: ToolCall[];
  stop: "end" | "tool" | "length" | "refusal" | "other";
  tokensIn: number;
  tokensOut: number;
  model: string;
  raw?: { from: string; value: unknown };
}

/** Everything an adapter needs to talk to one configured model. */
export interface Target {
  provider: string;
  baseUrl: string;
  apiKey: string | null;
  model: string;
  effort: Effort;
  capabilities: Capabilities;
}

export interface Adapter {
  /** The provider's words for an effort level, best match first. */
  effortWords(effort: Effort, model: string): string[];
  models(t: Target, signal?: AbortSignal): Promise<ModelInfo[]>;
  chat(t: Target, req: LlmRequest): Promise<LlmReply>;
}

/** Identifies which model wrote a raw turn. A different model must not receive it. */
export const rawOwner = (t: Target) => `${t.provider}|${t.baseUrl}|${t.model}`;

/** The word to send for effort, or undefined to leave the setting out. */
export function effortWord(t: Target, adapter: Adapter): string | undefined {
  if (t.effort === "auto" || t.capabilities.effortWire === null) return undefined;
  return t.capabilities.effortWire ?? adapter.effortWords(t.effort, t.model)[0];
}
