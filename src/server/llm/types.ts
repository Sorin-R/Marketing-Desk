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

/** What stands beside the words of a message. papers: PDF files. */
export interface Seen { images?: { mime: string; base64: string }[]; papers?: { name: string; base64: string }[] }

export type Turn =
  | ({ role: "user"; text: string } & Seen)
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

/** Lets the model search the web before it answers. */
export interface WebSearch {
  /** So many searches at most. Each one costs money. 0: the model that searched is asked once more, without a search. */
  most: number;
  /** Two letters, such as GB. */
  country?: string;
  timezone?: string;
}

export interface LlmRequest {
  system: string;
  turns: Turn[];
  tools?: ToolSpec[];
  /** Ask for data in this shape instead of prose. */
  json?: z.ZodType;
  /** Only for providers with a search of their own, see providers.ts. */
  search?: WebSearch;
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
  /** How often it searched the web, and the pages it saw there. */
  searches?: number;
  sources?: string[];
}

/** Everything an adapter needs to talk to one configured model. */
export interface Target {
  provider: string;
  baseUrl: string;
  apiKey: string | null;
  /** A subscription pays instead of a key. Its keys last an hour, so each request asks for the one that works now. */
  account?: { key(refused?: string): Promise<string>; fetch: typeof fetch };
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
