import { GoogleGenAI } from "@google/genai";
import OpenAI, { toFile } from "openai";
import { UserError } from "../context.ts";
import { phrases, spread, type Word } from "../../shared/said.ts";
import { MOST_SAID } from "../../shared/sound.ts";
import { LlmError, toLlmError } from "./errors.ts";
import { provider } from "./providers.ts";
import type { Llm } from "./service.ts";
import { heed } from "./stop.ts";
import type { Target } from "./types.ts";
import { lengthOf, readWav, writeWav } from "./voice.ts";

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
  /** Also says when each word comes. Without it, the app sends short pieces and works out the times itself. */
  timed?(t: Target, r: Recording, names: string[], signal: AbortSignal): Promise<Heard & { words: Word[] }>;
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
/* Times: OpenAI's lasting model gives none, and the one that does ends on 26 February 2027. Google gives them for each word. Read on 30 December 2026. */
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
      const answer = await heed(signal, client.interactions.create(
        {
          model: this.model, store: false,
          input: [{ type: "audio", mime_type: GOOGLE_NAME[KINDS[r.mime]!]!, data: Buffer.from(r.bytes).toString("base64") }],
          ...(names.length && { generation_config: { transcription_config: { custom_vocabulary: names } } }),
        },
        { fetchOptions: { signal }, timeout: TIMEOUT, maxRetries: 0 },
      ));
      const tokensIn = answer.usage?.total_input_tokens ?? 0;
      const tokensOut = answer.usage?.total_output_tokens ?? 0;
      return { text: answer.output_text ?? "", tokensIn, tokensOut, cost: tokensIn ? (tokensIn * 1.25 + tokensOut * 7.5) / 1e6 : (r.seconds / 60) * this.perMinute };
    },
    async timed(t, r, names, signal) {
      const client = new GoogleGenAI({ apiKey: t.apiKey ?? "", httpOptions: { baseUrl: t.baseUrl, timeout: TIMEOUT } });
      const answer = await heed(signal, client.interactions.create(
        {
          model: this.model, store: false,
          input: [{ type: "audio", mime_type: GOOGLE_NAME[KINDS[r.mime]!]!, data: Buffer.from(r.bytes).toString("base64") }],
          generation_config: { transcription_config: { mode: { type: "verbatim", timestamp_granularities: ["word"] }, ...(names.length && { custom_vocabulary: names }) } },
        },
        { fetchOptions: { signal }, timeout: TIMEOUT, maxRetries: 0 },
      ));
      const tokensIn = answer.usage?.total_input_tokens ?? 0, tokensOut = answer.usage?.total_output_tokens ?? 0;
      const words = (answer.steps ?? []).flatMap((s) => (s.type === "model_output" ? (s.content ?? []) : [])).flatMap((c) => (c.type === "text" ? timesIn(c.text, (c.annotations ?? []) as Noted[]) : []));
      return { text: answer.output_text ?? "", words, tokensIn, tokensOut, cost: tokensIn ? (tokensIn * 1.25 + tokensOut * 7.5) / 1e6 : (r.seconds / 60) * this.perMinute };
    },
  },
};

interface Noted { type?: string; text?: string; start_offset?: string; end_offset?: string; start_index?: number; end_index?: number }
/** Google notes for each word where it stands in the text, counted in bytes, and when it is said. The signs between two words belong to the first, a quotation mark in front to the second. */
function timesIn(text: string, notes: Noted[]): Word[] {
  const list = notes.filter((n) => n.type === "word_info" && Number.isFinite(parseFloat(n.start_offset ?? "")) && Number.isFinite(parseFloat(n.end_offset ?? "")));
  const bytes = Buffer.from(text), placed = list.length > 0 && list.every((n, i) => n.end_index !== undefined && (n.start_index ?? 0) >= (list[i - 1]?.end_index ?? 0));
  let left = placed ? bytes.subarray(0, list[0]!.start_index ?? 0).toString() : "";
  return list.map((n, i) => {
    const from = parseFloat(n.start_offset!), to = Math.max(from, parseFloat(n.end_offset!));
    if (!placed) return { text: `${i ? " " : ""}${n.text ?? ""}`, from, to };
    const all = left + bytes.subarray(n.start_index ?? 0, list[i + 1]?.start_index ?? bytes.length).toString();
    const parts = list[i + 1] ? /^(.*\S)(\s+\S*)$/su.exec(all) : null;
    left = parts?.[2] ?? "";
    return { text: (parts?.[1] ?? all).replace(/\s+/g, " "), from, to };
  });
}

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
  const ear = EARS[llm.target(id).provider]!;
  llm.checkLimit(id, (r.seconds / 60) * ear.perMinute);
  return (await ask(llm, id, (t, signal) => ear.listen(t, r, cleaned(names), signal), stop, onCost)).text.trim();
}

/** One request fails as a whole if a name holds a sign that the service does not take. */
const cleaned = (names: string[]) => names.map((n) => n.replace(/[<>\s]+/g, " ").trim().slice(0, 60)).filter(Boolean);

async function ask<T extends Heard>(llm: Llm, id: number, listen: (t: Target, signal: AbortSignal) => Promise<T>, stop?: AbortSignal, onCost?: (dollars: number) => void): Promise<T> {
  const target = llm.target(id);
  const signal = AbortSignal.any([AbortSignal.timeout(TIMEOUT), ...(stop ? [stop] : [])]);
  let heard: T;
  try {
    heard = await listen(target, signal);
  } catch (e) {
    const known = toLlmError(e, target.apiKey, signal);
    if (known.kind === "model") throw new LlmError("model", known.detail, "Your AI account cannot use the model that writes down speech.");
    if (known.kind === "request") throw new LlmError("request", known.detail, "The AI could not read this recording. Try it again.");
    throw known;
  }
  llm.recordOther(id, "voice", { ...heard, model: EARS[target.provider]!.model });
  onCost?.(heard.cost);
  return heard;
}

const AT_ONCE = 4;
/** When a service says that too much was asked at once, nothing was paid, so asking again costs nothing. */
const PAUSES = [3_000, 10_000];
/**
 * What is said in a part of a film, with the time of every word from the start of that part. Silence is not sent.
 * `wav`: one channel, 16 bits.
 */
export async function hearFilm(llm: Llm, wav: Uint8Array, names: string[], stop?: AbortSignal, onCost?: (dollars: number) => void): Promise<Word[]> {
  const id = listener(llm);
  if (id === null) throw new UserError("Writing down what is said needs an API key of OpenAI or Google Gemini. A ChatGPT plan cannot do it. Add one in Settings, AI models.", 409);
  const { rate, bytes } = readWav(Buffer.from(wav));
  const samples = Float32Array.from({ length: Math.floor(bytes.length / 2) }, (_, i) => bytes.readInt16LE(i * 2) / 32_768);
  const parts = phrases(samples, rate), seconds = samples.length / rate;
  if (!parts.length) return [];
  const ear = EARS[llm.target(id).provider]!, known = cleaned(names);
  if (ear.timed) {
    llm.checkLimit(id, (seconds / 60) * ear.perMinute);
    const heard = await ask(llm, id, (t, signal) => ear.timed!(t, { mime: "audio/wav", seconds, bytes: wav }, known, signal), stop, onCost);
    return heard.words.length ? heard.words : spread(heard.text, samples, rate);
  }
  llm.checkLimit(id, (parts.reduce((n, p) => n + p.to - p.from, 0) / 60) * ear.perMinute);
  const broken = new AbortController(), signal = AbortSignal.any([broken.signal, ...(stop ? [stop] : [])]);
  const found: Word[][] = [], rest = [...parts.entries()];
  const one = async (p: { from: number; to: number }, n = 0): Promise<string> => {
    const cut = writeWav({ rate, bytes: bytes.subarray(Math.floor(p.from * rate) * 2, Math.floor(p.to * rate) * 2) });
    try {
      return (await ask(llm, id, (t, s) => ear.listen(t, { mime: "audio/wav", seconds: p.to - p.from, bytes: cut }, known, s), signal, onCost)).text;
    } catch (e) {
      if (!(e instanceof LlmError) || e.kind !== "rate" || n >= PAUSES.length || signal.aborted) throw e;
      await new Promise((done) => setTimeout(done, PAUSES[n]));
      return one(p, n + 1);
    }
  };
  try {
    await Promise.all(Array.from({ length: AT_ONCE }, async () => {
      for (let next = rest.shift(); next && !signal.aborted; next = rest.shift()) found[next[0]] = spread(await one(next[1]), samples, rate, next[1].from, next[1].to);
    }));
    stop?.throwIfAborted();
  } catch (e) {
    broken.abort();
    throw e;
  }
  return found.flatMap((words, i) => words.map((w, n) => (n || !i ? w : { ...w, text: ` ${w.text.trimStart()}` })));
}
