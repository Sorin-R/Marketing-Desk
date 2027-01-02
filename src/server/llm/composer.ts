import type { TuneModel } from "../../shared/shots.ts";
import { LlmError, toLlmError } from "./errors.ts";
import { client } from "./filming.ts";
import { heed } from "./stop.ts";
import type { Target } from "./types.ts";

/** Music from Google, the only service here that says how it hands over music. Names and prices: its public documents, read on 31 December 2026. */
export const TUNES: TuneModel[] = [
  { id: "lyria-4", note: "newest", price: 0.1 },
  { id: "lyria-3.5", note: "", price: 0.08 },
];
export const canCompose = (provider: string) => provider === "gemini";
export const COMPOSES = 300_000;

interface Answer { status?: string; output_text?: string; errors?: { message?: string }[]; output_audio?: { data?: string }; steps?: { content?: { type: string; data?: string }[] }[] }
export async function compose(t: Target, prompt: string, signal: AbortSignal): Promise<Uint8Array> {
  try {
    // No second try by itself: every piece is paid.
    const r = await heed(signal, client(t, COMPOSES).interactions.create({ model: t.model, store: false, input: prompt } as never, { fetchOptions: { signal }, timeout: COMPOSES, maxRetries: 0 })) as unknown as Answer;
    const data = r.output_audio?.data ?? r.steps?.flatMap((s) => s.content ?? []).find((c) => c.type === "audio" && c.data)?.data;
    if (!data) throw new LlmError("output", r.output_text ?? r.errors?.[0]?.message ?? r.status ?? "", NO);
    return Buffer.from(data, "base64");
  } catch (e) {
    const known = toLlmError(e, t.apiKey, signal);
    if (known.message !== NO && /prohibited|recitation|safety|blocklist|content_blocked/i.test(known.detail)) throw new LlmError("output", known.detail, NO);
    if (known.kind === "timeout") throw new LlmError("timeout", known.detail, "The music took too long. Look at your costs at Google before you try again.");
    throw known;
  }
}
const NO = "The AI did not want to make this music. Leave out names of singers, bands and songs, and describe the mood instead.";
