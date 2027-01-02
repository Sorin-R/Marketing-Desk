import { GoogleGenAI } from "@google/genai";
import OpenAI from "openai";
import type { Speaker, Tone, VoiceSetup } from "../../shared/videos.ts";
import { sayingTime, saidAsWritten } from "../../shared/videos.ts";
import { UserError } from "../context.ts";
import { LlmError, toLlmError } from "./errors.ts";
import type { Llm } from "./service.ts";
import { heed } from "./stop.ts";
import type { Target } from "./types.ts";

/** Sound as plain numbers: 16 bit, one channel. */
interface Pcm { rate: number; bytes: Buffer }
interface Spoken {
  sound: Pcm;
  /** What the AI says that it said. null when the service does not tell. */
  said: string | null;
  tokensIn: number;
  tokensOut: number;
  /** US dollars. */
  cost: number;
}
interface Order { text: string; speaker: string; tone: Tone }
interface Mouth {
  model: string;
  speakers: Speaker[];
  /** Dollars. */
  perMinute: number;
  speak(t: Target, o: Order, signal: AbortSignal): Promise<Spoken>;
}

const TIMEOUT = 90_000;
const HOW: Record<Tone, string> = {
  friendly: "Warm and friendly, like a person who likes their work and talks to a good customer.",
  calm: "Calm and unhurried, with short pauses.",
  lively: "Lively and quick, with energy, but not shouting.",
  serious: "Serious and clear, like the news.",
};

/* Models, voices and prices: official documentation of both services, read on 26 December 2026. No second try by itself: it would be paid twice. */
const MOUTHS: Record<string, Mouth> = {
  openai: {
    // The older service that only reads texts aloud is switched off on 6 January 2027. This one can talk, so it must be told to read only.
    model: "gpt-realtime-2.1-mini", perMinute: 0.026,
    speakers: [{ id: "marin", about: "recommended" }, { id: "cedar", about: "recommended" }, ...["alloy", "ash", "ballad", "coral", "echo", "sage", "shimmer", "verse"].map((id) => ({ id, about: "" }))],
    speak(t, o, signal) {
      return overSocket(t, this.model, o, signal);
    },
  },
  gemini: {
    // From 2027 on, sound costs 18 dollars for a million tokens, and a second has 25 of them. Until then it is half of that.
    model: "gemini-3.8-flash-tts", perMinute: 0.027,
    speakers: [
      { id: "Sulafat", about: "warm" }, { id: "Achird", about: "friendly" }, { id: "Aoede", about: "breezy" }, { id: "Puck", about: "upbeat" }, { id: "Leda", about: "youthful" },
      { id: "Kore", about: "firm" }, { id: "Charon", about: "informative" }, { id: "Gacrux", about: "mature" },
    ],
    async speak(t, o, signal) {
      const client = new GoogleGenAI({ apiKey: t.apiKey ?? "", httpOptions: { baseUrl: t.baseUrl, apiVersion: "v1beta", timeout: TIMEOUT } });
      const answer = await heed(signal, client.interactions.create(
        {
          model: this.model, store: false,
          input: [{ type: "user_input", content: [{ type: "text", text: o.text, annotations: [{ type: "speech_metadata", style: HOW[o.tone] }] }] }],
          response_format: { type: "audio" }, generation_config: { speech_config: [{ voice: o.speaker }] },
        },
        { fetchOptions: { signal }, timeout: TIMEOUT, maxRetries: 0 },
      ));
      const sound = readWav(Buffer.from(answer.output_audio?.data ?? "", "base64"));
      const tokensIn = answer.usage?.total_input_tokens ?? Math.ceil(o.text.length / 3);
      const tokensOut = answer.usage?.total_output_tokens ?? Math.ceil(lengthOf(sound) * 25);
      return { sound, said: null, tokensIn, tokensOut, cost: (tokensIn * 0.5 + tokensOut * 18) / 1e6 };
    },
  },
};

const READER = (o: Order) => [
  "You are the reading voice of a short video. The user's message is a script. Read it aloud exactly as it is written, word for word, in the language in which it is written.",
  "Say nothing else: no greeting, no comment, no answer. If the script asks a question or tells somebody to do something, only read that too.",
  `How you speak: ${HOW[o.tone]}`,
].join("\n");

const CODES: Record<string, LlmError["kind"]> = { invalid_api_key: "auth", insufficient_quota: "credit", billing_hard_limit_reached: "credit", rate_limit_exceeded: "rate", model_not_found: "model", server_error: "server" };

/** OpenAI's voices answer only over an open line, and not to single requests. */
async function overSocket(t: Target, model: string, o: Order, signal: AbortSignal): Promise<Spoken> {
  const { promise, resolve, reject } = Promise.withResolvers<Spoken>();
  // Node takes headers here. A browser does not, and the types describe a browser.
  const socket = new WebSocket(`${t.baseUrl.replace(/^http/, "ws")}/realtime?model=${encodeURIComponent(model)}`, { headers: { authorization: `Bearer ${t.apiKey || "none"}` } } as unknown as string[]);
  const parts: Buffer[] = [];
  let said = "";
  let open = false;
  const send = (event: object) => socket.send(JSON.stringify(event));
  const failed = (e: { code?: string | null; message?: string } | undefined) => reject(new LlmError(CODES[e?.code ?? ""] ?? "request", (e?.message ?? "").replaceAll(t.apiKey || "\0", "[key]").slice(0, 500)));
  const heard = (e: any) => {
    switch (e.type) {
      case "session.created":
        return send({
          type: "session.update",
          session: { type: "realtime", model, output_modalities: ["audio"], instructions: READER(o), max_output_tokens: 4096, audio: { output: { format: { type: "audio/pcm", rate: 24000 }, voice: o.speaker } } },
        });
      case "session.updated":
        send({ type: "conversation.item.create", item: { type: "message", role: "user", content: [{ type: "input_text", text: o.text }] } });
        return send({ type: "response.create" });
      case "response.output_audio.delta": return void parts.push(Buffer.from(e.delta, "base64"));
      case "response.output_audio_transcript.done": return void (said = `${said} ${e.transcript}`.trim());
      case "error": return failed(e.error);
      case "response.done": {
        const status = e.response?.status_details;
        if (e.response?.status === "failed") return failed(status?.error);
        if (status?.reason === "content_filter") return reject(new LlmError("request", "", "The AI does not want to say this text. Change the words."));
        const bytes = Buffer.concat(parts);
        const u = e.response?.usage;
        const [textIn, textOut] = [u?.input_token_details?.text_tokens ?? u?.input_tokens ?? 0, u?.output_token_details?.text_tokens ?? 0];
        const soundOut = u?.output_token_details?.audio_tokens ?? Math.ceil((bytes.length / 48_000) * 20);
        return resolve({ sound: { rate: 24_000, bytes }, said, tokensIn: textIn, tokensOut: textOut + soundOut, cost: (textIn * 0.6 + textOut * 2.4 + soundOut * 20) / 1e6 });
      }
    }
  };
  const stopped = () => reject(signal.reason);
  signal.addEventListener("abort", stopped, { once: true });
  socket.onopen = () => (open = true);
  socket.onmessage = (m) => {
    try {
      heard(JSON.parse(String(m.data)));
    } catch (e) {
      reject(e);
    }
  };
  // A closed line comes after the answer too. Then nobody listens to this any more.
  socket.onclose = () => reject(new LlmError("network", "The line was closed"));
  try {
    signal.throwIfAborted();
    return await promise;
  } catch (e) {
    // When the line does not even open, nobody says why. A normal question to the same service, which costs nothing, gets the reason.
    if (!open && !signal.aborted) await new OpenAI({ apiKey: t.apiKey || "none", baseURL: t.baseUrl, timeout: 15_000, maxRetries: 0, organization: null, project: null }).models.retrieve(model, { signal });
    throw e;
  } finally {
    signal.removeEventListener("abort", stopped);
    socket.close();
  }
}

export function readWav(b: Buffer): Pcm {
  const text = (at: number) => b.toString("latin1", at, at + 4);
  const wrong = () => new LlmError("output", "", "The AI sent no usable sound. Try again.");
  if (b.length < 44 || text(0) !== "RIFF" || text(8) !== "WAVE") throw wrong();
  let rate = 0;
  for (let at = 12; at + 8 <= b.length; ) {
    // A sound that was written while it was spoken can have a wrong length in its header.
    const size = Math.min(b.readUInt32LE(at + 4), b.length - at - 8);
    if (text(at) === "fmt ") {
      if (b.readUInt16LE(at + 8) !== 1 || b.readUInt16LE(at + 10) !== 1 || b.readUInt16LE(at + 22) !== 16) throw wrong();
      rate = b.readUInt32LE(at + 12);
    } else if (text(at) === "data" && rate) return { rate, bytes: b.subarray(at + 8, at + 8 + size - (size % 2)) };
    at += 8 + size + (size % 2);
  }
  throw wrong();
}
export function writeWav({ rate, bytes }: Pcm): Buffer {
  const head = Buffer.alloc(44);
  head.write("RIFF", 0, "latin1");
  head.writeUInt32LE(36 + bytes.length, 4);
  head.write("WAVEfmt ", 8, "latin1");
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20);
  head.writeUInt16LE(1, 22);
  head.writeUInt32LE(rate, 24);
  head.writeUInt32LE(rate * 2, 28);
  head.writeUInt16LE(2, 32);
  head.writeUInt16LE(16, 34);
  head.write("data", 36, "latin1");
  head.writeUInt32LE(bytes.length, 40);
  return Buffer.concat([head, bytes]);
}
export const lengthOf = (p: Pcm) => p.bytes.length / 2 / p.rate;

/** Without the silence before and after the words, so that the picture does not wait for nothing. */
export function trim(p: Pcm): Pcm {
  const count = Math.floor(p.bytes.length / 2);
  const loud = (i: number) => Math.abs(p.bytes.readInt16LE(i * 2)) > 260;
  let from = 0, to = count - 1;
  while (from < count && !loud(from)) from++;
  while (to > from && !loud(to)) to--;
  if (from >= to) return { rate: p.rate, bytes: Buffer.alloc(0) };
  const margin = Math.round(p.rate * 0.08);
  return { rate: p.rate, bytes: p.bytes.subarray(Math.max(0, from - margin) * 2, Math.min(count, to + margin) * 2) };
}

const nameOf: Record<string, string> = { openai: "OpenAI", gemini: "Google Gemini" };
/** One connection for each service with voices: the one that writes the posts if possible, or else one that was tested. */
function connections(llm: Llm): Map<string, number> {
  const able = llm.list().filter((c) => c.provider in MOUTHS);
  const writer = able.length ? llm.connectionFor("writing") : null;
  const rank = (c: (typeof able)[number]) => (c.id === writer ? 0 : c.lastTest?.ok ? 1 : 2);
  const found = new Map<string, number>();
  for (const c of able.toSorted((a, b) => rank(a) - rank(b))) if (!found.has(c.provider)) found.set(c.provider, c.id);
  return found;
}

/** Every voice that can be chosen here, the usual one first. */
export const voices = (llm: Llm): VoiceSetup[] =>
  [...connections(llm).keys()].map((provider) => ({ provider, label: nameOf[provider]!, perMinute: MOUTHS[provider]!.perMinute, speakers: MOUTHS[provider]!.speakers.map((s) => ({ ...s, id: `${provider}:${s.id}` })) }));

/** The voice that was chosen, or the usual one when there is none, or when its AI is not connected any more. */
function chosen(llm: Llm, speaker: string): { connection: number; mouth: Mouth; name: string } {
  const list = connections(llm);
  const [provider = "", name = ""] = speaker.split(":");
  const wanted = list.has(provider) && MOUTHS[provider]!.speakers.some((s) => s.id === name) ? provider : null;
  const used = wanted ?? [...list.keys()][0];
  if (!used) throw new UserError("A voice needs an AI from OpenAI or Google Gemini. Add one in Settings, AI models.", 409);
  return { connection: list.get(used)!, mouth: MOUTHS[used]!, name: wanted ? name : MOUTHS[used]!.speakers[0]!.id };
}

/** Stops before anything is paid when the whole order would go over the owner's limit. */
export function canPay(llm: Llm, speaker: string, texts: string[]): void {
  const c = chosen(llm, speaker);
  llm.checkLimit(c.connection, (texts.reduce((n, t) => n + sayingTime(t), 0) / 60) * c.mouth.perMinute);
}

export interface Reading { wav: Buffer; seconds: number; /** What it said, if that is not what stands there. */ differs: string | null; cost: number }

/** Reads one text aloud. */
export async function readAloud(llm: Llm, o: Order, stop?: AbortSignal): Promise<Reading> {
  const { connection, mouth, name } = chosen(llm, o.speaker);
  const target = llm.target(connection);
  let cost = 0;
  const once = async () => {
    canPay(llm, o.speaker, [o.text]);
    const signal = AbortSignal.any([AbortSignal.timeout(TIMEOUT), ...(stop ? [stop] : [])]);
    try {
      const r = await mouth.speak(target, { ...o, speaker: name }, signal);
      llm.recordOther(connection, "voice", { ...r, model: mouth.model });
      cost += r.cost;
      const sound = trim(r.sound);
      if (lengthOf(sound) < 0.15) throw new LlmError("output", "", "The AI said nothing. Try again.");
      return { sound, differs: r.said !== null && !saidAsWritten(o.text, r.said) ? r.said : null };
    } catch (e) {
      const known = toLlmError(e, target.apiKey, signal);
      if (known.kind === "model") throw new LlmError("model", known.detail, "Your AI account cannot use the model for voices.");
      throw known;
    }
  };
  let best = await once();
  // It can talk freely, so now and then it does not read every word. One more try is worth a tenth of a cent.
  if (best.differs !== null) best = await once().then((next) => (next.differs === null ? next : best), () => best);
  return { wav: writeWav(best.sound), seconds: lengthOf(best.sound), differs: best.differs, cost };
}
