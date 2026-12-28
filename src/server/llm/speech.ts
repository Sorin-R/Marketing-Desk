import { GoogleGenAI } from "@google/genai";
import OpenAI, { toFile } from "openai";
import { UserError } from "../context.ts";
import { MOST_SAID } from "../../shared/sound.ts";
import { LlmError, toLlmError } from "./errors.ts";
import { provider } from "./providers.ts";
import type { Llm } from "./service.ts";
import type { Target } from "./types.ts";
import { lengthOf, readWav } from "./voice.ts";

/** A spoken message. */
export interface Recording {
  mime: string;
  seconds: number;
  bytes: Uint8Array;
}
interface Heard {
  text: string;
  tokensIn: number;
  tokensOut: number;
  /** US dollars. */
  cost: number;
}
interface Ear {
  model: string;
  /** Dollars. Both services count the length of the recording. */
  perMinute: number;
  listen(t: Target, r: Recording, names: string[], signal: AbortSignal): Promise<Heard>;
}

/** Kinds of sound that both services take, with the ending that OpenAI recognises them by. Telegram's own ending "oga" is not among them. */
const KINDS: Record<string, string> = {
  "audio/ogg": "ogg", "audio/mpeg": "mp3", "audio/mp3": "mp3", "audio/mp4": "m4a", "audio/m4a": "m4a", "audio/x-m4a": "m4a",
  "audio/wav": "wav", "audio/x-wav": "wav", "audio/webm": "webm", "audio/flac": "flac", "audio/x-flac": "flac",
};
const GOOGLE_NAME: Record<string, string> = { mp3: "audio/mp3", m4a: "audio/m4a", wav: "audio/wav", flac: "audio/flac", ogg: "audio/ogg", webm: "audio/webm" };
export const canHear = (mime: string): boolean => mime in KINDS;

const TIMEOUT = 120_000;

/* Models, prices and limits: official documentation of both services, read on 25 December 2026. No second try by itself: it would be paid twice. */
const EARS: Record<string, Ear> = {
  openai: {
    model: "gpt-transcribe", perMinute: 0.0045,
    async listen(t, r, names, signal) {
      const client = new OpenAI({ apiKey: t.apiKey || "none", baseURL: t.baseUrl, timeout: TIMEOUT, maxRetries: 0, organization: null, project: null });
      const kind = KINDS[r.mime]!;
      const answer = await client.audio.transcriptions.create(
        { model: this.model, file: await toFile(r.bytes, `voice.${kind}`, { type: r.mime }), response_format: "json", ...(names.length && { keywords: names }) },
        { signal },
      );
      const u = answer.usage;
      const seconds = u?.type === "duration" ? u.seconds : r.seconds;
      return { text: answer.text, tokensIn: u?.type === "tokens" ? u.input_tokens : 0, tokensOut: u?.type === "tokens" ? u.output_tokens : 0, cost: (seconds / 60) * this.perMinute };
    },
  },
  gemini: {
    model: "gemini-transcribe-1", perMinute: 0.0032,
    async listen(t, r, names, signal) {
      const client = new GoogleGenAI({ apiKey: t.apiKey ?? "", httpOptions: { baseUrl: t.baseUrl, timeout: TIMEOUT } });
      const answer = await client.interactions.create(
        {
          model: this.model, store: false,
          input: [{ type: "audio", mime_type: GOOGLE_NAME[KINDS[r.mime]!]!, data: Buffer.from(r.bytes).toString("base64") }],
          ...(names.length && { generation_config: { transcription_config: { custom_vocabulary: names } } }),
        },
        { fetchOptions: { signal }, timeout: TIMEOUT, maxRetries: 0 },
      );
      const tokensIn = answer.usage?.total_input_tokens ?? 0;
      const tokensOut = answer.usage?.total_output_tokens ?? 0;
      return { text: answer.output_text ?? "", tokensIn, tokensOut, cost: tokensIn ? (tokensIn * 1.25 + tokensOut * 7.5) / 1e6 : (r.seconds / 60) * this.perMinute };
    },
  },
};

/** The connection that turns speech into text: the one that writes the posts if it can, or else the first that is able to. null when there is none. */
export function listener(llm: Llm): number | null {
  const able = llm.list().filter((c) => c.provider in EARS);
  const writer = able.length ? llm.connectionFor("writing") : null;
  return (able.find((c) => c.id === writer) ?? able.find((c) => c.lastTest?.ok) ?? able[0])?.id ?? null;
}

const NO_EAR = "Speaking needs an API key of OpenAI or Google Gemini. A ChatGPT plan cannot do it. Add one in the app, in Settings, AI models, or type your message.";
/** Who writes down spoken words in the chat, and what a minute costs in US dollars. null: nobody can. */
export function howItHears(llm: Llm): { name: string; perMinute: number } | null {
  const id = listener(llm), who = id === null ? null : llm.list().find((c) => c.id === id)!.provider;
  return who ? { name: provider(who).name, perMinute: EARS[who]!.perMinute } : null;
}

/** Spoken in the chat. The browser sends it as WAV, so the length that is paid for can be measured here. */
export async function hearChat(llm: Llm, bytes: Uint8Array, names: string[], stop?: AbortSignal): Promise<string> {
  if (listener(llm) === null) throw new UserError(NO_EAR, 409);
  let seconds: number;
  try { seconds = lengthOf(readWav(Buffer.from(bytes))); } catch { throw new UserError("This is not a recording that the app can read. Record it again."); }
  if (seconds < 0.2) throw new UserError("Nothing was heard. Check the microphone, and speak closer to it.");
  if (seconds > MOST_SAID + 1) throw new UserError("This recording is longer than five minutes. Speak in shorter parts.", 413);
  return hearVoice(llm, { mime: "audio/wav", seconds, bytes }, names, stop);
}

/** What was said, word for word. `names` helps with words that no dictionary knows, such as the name of the business. */
export async function hearVoice(llm: Llm, r: Recording, names: string[], stop?: AbortSignal, onCost?: (dollars: number) => void): Promise<string> {
  const id = listener(llm);
  if (id === null) throw new UserError(NO_EAR, 409);
  const target = llm.target(id);
  const ear = EARS[target.provider]!;
  llm.checkLimit(id, (r.seconds / 60) * ear.perMinute);
  const signal = AbortSignal.any([AbortSignal.timeout(TIMEOUT), ...(stop ? [stop] : [])]);
  let heard: Heard;
  try {
    // One request fails as a whole if a name holds a sign that the service does not take.
    heard = await ear.listen(target, r, names.map((n) => n.replace(/[<>\s]+/g, " ").trim().slice(0, 60)).filter(Boolean), signal);
  } catch (e) {
    const known = toLlmError(e, target.apiKey, signal);
    if (known.kind === "model") throw new LlmError("model", known.detail, "Your AI account cannot use the model for voice notes. Please type your message.");
    if (known.kind === "request") throw new LlmError("request", known.detail, "The AI could not read this recording. Record it again, or type your message.");
    throw known;
  }
  llm.recordOther(id, "voice", { ...heard, model: ear.model });
  onCost?.(heard.cost);
  return heard.text.trim();
}
