import OpenAI from "openai";
import type { ModelInfo } from "../../shared/types.ts";
import { LlmError, toLlmError } from "./errors.ts";
import { openai } from "./openai.ts";
import { askByResponses } from "./openai-responses.ts";
import { type Adapter, effortWord, type Target } from "./types.ts";

/** One try only: when the plan has reached its limit, asking again at once does not help. */
const client = (t: Target, key: string) => new OpenAI({ apiKey: key, baseURL: t.baseUrl, timeout: 300_000, maxRetries: 0, organization: null, project: null, fetch: t.account!.fetch });

/** What OpenAI says about the plan, in words for its owner. */
function inWords(error: unknown, key: string, signal?: AbortSignal): LlmError {
  const e = toLlmError(error, key, signal);
  const said = `${(error as { code?: unknown } | null)?.code ?? ""} ${e.detail}`;
  if (/usage_limit_exceeded/.test(said)) return new LlmError("limit", e.detail, "Usage limit reached. Your ChatGPT plan, or the limit you set there for this app, is used up for now. Look at it on chatgpt.com/settings/usage.");
  if (/user_not_eligible/.test(said)) return new LlmError("access", e.detail, "ChatGPT does not allow this account to use its plan in other apps. An API key from OpenAI works instead.");
  if (/scope_not_authorized|invalid_authorization_context/.test(said)) return new LlmError("access", e.detail, "This sign-in may not use your ChatGPT plan. Open Settings, AI models, and press Sign in again.");
  if (/usage_unavailable|user_unavailable/.test(said)) return new LlmError("server", e.detail, "ChatGPT cannot say right now how much of your plan is left. Try again in a few minutes.");
  if (e.kind === "auth") return new LlmError("auth", e.detail, "ChatGPT did not accept the sign-in. Open Settings, AI models, and press Sign in again.");
  if (e.kind === "access") return new LlmError("access", e.detail, `ChatGPT did not allow this. It may not be offered in your country or for your plan.${e.detail && ` It said: ${e.detail.slice(0, 200)}`}`);
  return e;
}

/** A key can lose its worth before its time, for example after a new password. Then the app asks for a new one, once. */
async function withKey<T>(t: Target, signal: AbortSignal | undefined, work: (key: string) => Promise<T>): Promise<T> {
  if (!t.account) throw new LlmError("auth", "", "Sign in with ChatGPT first, in Settings, AI models.");
  const key = await t.account.key();
  try {
    return await work(key);
  } catch (first) {
    if (toLlmError(first, key, signal).kind !== "auth") throw inWords(first, key, signal);
    const next = await t.account.key(key);
    try {
      return await work(next);
    } catch (second) {
      throw inWords(second, next, signal);
    }
  }
}

export const chatgpt: Adapter = {
  effortWords: openai.effortWords,

  models: (t, signal) => withKey(t, signal, async (key) => {
    const body = await client(t, key).get<{ models?: { slug?: unknown; display_name?: unknown; visibility?: unknown }[] }>("/models", { signal });
    if (!Array.isArray(body.models)) throw new LlmError("server", "The model list has an unknown format");
    // The order is OpenAI's own: the best choice comes first.
    return body.models.flatMap((m): ModelInfo[] => (typeof m.slug === "string" && m.visibility === "list" ? [{ id: m.slug, name: typeof m.display_name === "string" ? m.display_name : m.slug }] : []));
  }),

  chat: (t, req) => withKey(t, req.signal, (key) => askByResponses(client(t, key), t, req, effortWord(t, chatgpt))),
};
