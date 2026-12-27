import Anthropic from "@anthropic-ai/sdk";
import { ApiError as GeminiError } from "@google/genai";
import OpenAI from "openai";

export type LlmErrorKind =
  | "auth" | "credit" | "access" | "model" | "rate" | "request" | "network" | "timeout" | "server" | "limit" | "aborted" | "output";

const MESSAGES: Record<LlmErrorKind, string> = {
  auth: "The API key was not accepted. Copy it again from the provider's website.",
  credit: "The key is correct, but the account has no credit left. Add credit on the provider's website.",
  access: "This account is not allowed to use that model or service.",
  model: "The provider does not know this model name, or your account cannot use it.",
  rate: "Too many requests right now. Wait a minute and try again.",
  request: "The provider rejected the request.",
  network: "The provider could not be reached. Check the web address and your internet connection.",
  timeout: "The model took too long to answer.",
  server: "The provider has a problem on its side. Try again later.",
  limit: "The monthly spending limit you set for this model has been reached.",
  aborted: "Stopped.",
  output: "The model's answer could not be used. Try again, or choose a stronger model.",
};

/** One error type for every provider, with a message written for the user. */
export class LlmError extends Error {
  kind: LlmErrorKind;
  detail: string;
  constructor(kind: LlmErrorKind, detail = "", message = MESSAGES[kind]) {
    super(message);
    this.name = "LlmError";
    this.kind = kind;
    this.detail = detail;
  }
}

/** Another provider may succeed where this one failed. */
export const canUseBackup = (e: LlmError) =>
  ["auth", "credit", "access", "model", "rate", "network", "timeout", "server", "limit"].includes(e.kind);

function redact(text: string, key: string | null): string {
  const clean = key ? text.replaceAll(key, "[key]") : text;
  return clean.slice(0, 500);
}

function fromStatus(status: number | undefined, text: string): LlmErrorKind {
  // The status alone does not separate "slow down" from "no money left", so the text is read for that one case.
  if (/insufficient[_ ](quota|balance|credit)|credit balance|out of credit|exceeded your current quota|billing/i.test(text)) {
    if (status === 400 || status === 402 || status === 403 || status === 429) return "credit";
  }
  switch (status) {
    case 401: return "auth";
    case 402: return "credit";
    case 403: return "access";
    case 404: return "model";
    case 408: return "timeout";
    case 429: return "rate";
    case 400: return /api[_ ]?key/i.test(text) && /invalid|not valid|incorrect/i.test(text) ? "auth" : "request";
  }
  if (status === undefined) return "network";
  return status >= 500 ? "server" : "request";
}

/** Why the connection failed is hidden in the cause of the cause. */
function causeOf(error: unknown): string {
  let code = "";
  for (let e = error as { code?: unknown; cause?: unknown } | undefined, i = 0; e && i < 5; e = e.cause as typeof e, i++) if (typeof e.code === "string") code = e.code;
  return code;
}

function connectionError(error: unknown, text: string): LlmError {
  const code = causeOf(error);
  const detail = code ? `${text} (${code})` : text;
  if (!/CERT|ISSUER|SIGNATURE/.test(code)) return new LlmError("network", detail);
  return new LlmError("network", detail, "The secure connection could not be trusted. A virus scanner or company network may be checking it with a certificate that this app does not know.");
}

export function toLlmError(error: unknown, key: string | null, signal?: AbortSignal): LlmError {
  if (error instanceof LlmError) return error;
  const text = redact(error instanceof Error ? error.message : String(error), key);
  if (signal?.aborted) return new LlmError((signal.reason as Error | undefined)?.name === "TimeoutError" ? "timeout" : "aborted", text);
  if (error instanceof Anthropic.APIUserAbortError || error instanceof OpenAI.APIUserAbortError) return new LlmError("aborted", text);
  if (error instanceof Anthropic.APIConnectionTimeoutError || error instanceof OpenAI.APIConnectionTimeoutError) return new LlmError("timeout", text);
  if (error instanceof Anthropic.APIConnectionError || error instanceof OpenAI.APIConnectionError) return connectionError(error, text);
  if (error instanceof Anthropic.APIError || error instanceof OpenAI.APIError || error instanceof GeminiError) {
    return new LlmError(fromStatus(error.status, text), text);
  }
  if (error instanceof TypeError && /fetch/i.test(error.message)) return connectionError(error, text);
  // Google's newer service has error types of its own, which its library does not export.
  const status = (error as { status?: unknown } | null)?.status;
  if (typeof status === "number") return new LlmError(fromStatus(status, text), text);
  if (error instanceof Error && /connection/i.test(error.name + error.constructor.name)) return connectionError(error, text);
  return new LlmError("server", text);
}
