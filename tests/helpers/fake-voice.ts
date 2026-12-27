import { createHash } from "node:crypto";
import type http from "node:http";
import type { Duplex } from "node:stream";
import { writeWav } from "../../src/server/llm/voice.ts";
import { reply } from "./fake-services.ts";

/** Stand-ins for the voices of OpenAI and Google. They keep the real rules and hum instead of speaking. */

const RATE = 24_000;
/** A hum with a beat for every word, and silence before and after it. */
export function hum(text: string, silence = 0.5): Buffer {
  const words = Math.max(1, text.trim().split(/\s+/).length);
  const n = Math.round(RATE * (silence * 2 + words * 0.4));
  const out = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) {
    const t = i / RATE - silence;
    if (t >= 0 && t < words * 0.4) out.writeInt16LE(Math.round(9000 * Math.sin(2 * Math.PI * (180 + 30 * Math.floor(t / 0.4)) * t) * (0.25 + Math.abs(Math.sin((Math.PI * t) / 0.4)))), i * 2);
  }
  return out;
}

export interface Said { model: string; voice: string; text: string; instructions: string }

/** The few parts of the WebSocket protocol that both sides use here. */
function line(socket: Duplex, key: string, onText: (text: string) => void) {
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${createHash("sha1").update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest("base64")}\r\n\r\n`);
  const send = (code: number, body: Buffer) => {
    const head = body.length < 126 ? Buffer.from([0x80 | code, body.length]) : body.length < 65_536 ? Buffer.from([0x80 | code, 126, body.length >> 8, body.length & 255]) : Buffer.concat([Buffer.from([0x80 | code, 127, 0, 0, 0, 0]), Buffer.from(Uint32Array.of(body.length).buffer).reverse()]);
    if (!socket.destroyed) socket.write(Buffer.concat([head, body]));
  };
  let rest = Buffer.alloc(0);
  socket.on("error", () => undefined);
  socket.on("data", (part: Buffer) => {
    rest = Buffer.concat([rest, part]);
    while (rest.length >= 6) {
      let size = rest[1]! & 127, at = 2;
      if (size === 126) { size = rest.readUInt16BE(2); at = 4; } else if (size === 127) { size = Number(rest.readBigUInt64BE(2)); at = 10; }
      if (rest.length < at + 4 + size) return;
      const mask = rest.subarray(at, at + 4);
      const body = Buffer.from(rest.subarray(at + 4, at + 4 + size).map((b, i) => b ^ mask[i % 4]!));
      const code = rest[0]! & 15;
      rest = rest.subarray(at + 4 + size);
      if (code === 8) { send(8, body); socket.end(); } else if (code === 1) onText(body.toString("utf8"));
    }
  });
  return { send: (event: object) => send(1, Buffer.from(JSON.stringify(event))), close: () => { send(8, Buffer.from([3, 232])); socket.end(); } };
}

const VOICES = ["alloy", "ash", "ballad", "coral", "echo", "sage", "shimmer", "verse", "marin", "cedar"];

/**
 * OpenAI's open line. Words in the text steer it: "misread" is read wrongly once, "always wrong" every time, "forbidden" is refused,
 * "broken" fails, "hang up" closes the line, "silence" says nothing.
 */
export function openAiLine(said: Said[] = [], delay = 0) {
  const tried = new Set<string>();
  return (req: http.IncomingMessage, socket: Duplex): void => {
    const url = new URL(req.url!, "http://x");
    const model = url.searchParams.get("model") ?? "";
    if (!url.pathname.endsWith("/realtime") || !/^Bearer sk-/.test(req.headers.authorization ?? "") || req.headers.authorization!.includes("wrong") || model !== "gpt-realtime-2.1-mini" || req.headers["openai-beta"]) return void socket.end("HTTP/1.1 401 Unauthorized\r\n\r\n");
    let session: any = null;
    let text = "";
    const talk = line(socket, req.headers["sec-websocket-key"]!, (raw) => {
      const e = JSON.parse(raw);
      const no = (message: string, code: string | null = null) => talk.send({ type: "error", event_id: "e", error: { type: "invalid_request_error", code, message, param: null } });
      if (e.type === "session.update") {
        const s = e.session;
        const strange = Object.keys(s).find((k) => !["type", "model", "output_modalities", "instructions", "max_output_tokens", "audio"].includes(k));
        if (strange) return no(`Unknown parameter: 'session.${strange}'.`);
        if (s.type !== "realtime" || s.output_modalities?.join() !== "audio" || s.audio?.output?.format?.type !== "audio/pcm" || s.audio.output.format.rate !== RATE || !VOICES.includes(s.audio.output.voice) || !(s.max_output_tokens >= 1 && s.max_output_tokens <= 4096)) return no("Invalid value.");
        session = s;
        return talk.send({ type: "session.updated", session: s });
      }
      if (e.type === "conversation.item.create") {
        if (e.item?.type !== "message" || e.item.role !== "user" || e.item.content?.[0]?.type !== "input_text") return no("Invalid item.");
        text = e.item.content[0].text;
        return talk.send({ type: "conversation.item.added", item: e.item });
      }
      if (e.type !== "response.create" || !session || !text) return no(`Invalid event '${e.type}'.`);
      if (/hang up/i.test(text)) return talk.close();
      if (/no credit/i.test(text)) return no("You exceeded your current quota, please check your plan and billing details.", "insufficient_quota");
      talk.send({ type: "response.created", response: { status: "in_progress" } });
      if (/broken/i.test(text)) return talk.send({ type: "response.done", response: { status: "failed", status_details: { type: "failed", error: { type: "server_error", code: "server_error", message: "The server had an error." } } } });
      if (/forbidden/i.test(text)) return talk.send({ type: "response.done", response: { status: "incomplete", status_details: { type: "incomplete", reason: "content_filter" } } });
      said.push({ model, voice: session.audio.output.voice, text, instructions: session.instructions });
      const wrong = /always wrong/i.test(text) || (/misread/i.test(text) && !tried.has(text));
      tried.add(text);
      const spoken = wrong ? "Sure! Here is a nice sentence for you." : text;
      const sound = /silence/i.test(text) ? Buffer.alloc(RATE) : hum(spoken);
      setTimeout(() => {
        for (let i = 0; i < sound.length; i += 24_000) talk.send({ type: "response.output_audio.delta", response_id: "r", item_id: "i", delta: sound.subarray(i, i + 24_000).toString("base64") });
        talk.send({ type: "response.output_audio.done" });
        talk.send({ type: "response.output_audio_transcript.done", transcript: spoken });
        const audio_tokens = Math.ceil((sound.length / 2 / RATE) * 20);
        talk.send({ type: "response.done", response: { status: "completed", status_details: null, usage: { input_tokens: 150, output_tokens: audio_tokens + 20, total_tokens: 170 + audio_tokens, input_token_details: { text_tokens: 150, audio_tokens: 0 }, output_token_details: { text_tokens: 20, audio_tokens } } } });
      }, delay);
    });
    talk.send({ type: "session.created", session: { type: "realtime", model } });
  };
}

/** Google's voices. They answer to a single request. */
export const googleVoice = (said: Said[] = []) => (req: { path: string; headers: http.IncomingHttpHeaders; json: any }, res: http.ServerResponse): boolean => {
  if (req.path.split("?")[0] !== "/v1beta/interactions" || req.json?.response_format?.type !== "audio") return false;
  const refuse = (message: string) => (reply(res, 400, { error: { code: 400, message, status: "INVALID_ARGUMENT" } }), true);
  const step = req.json.input?.[0];
  const voice = req.json.generation_config?.speech_config?.[0]?.voice;
  if (req.json.store !== false) return refuse("The app must not leave texts at Google.");
  if (req.json.model !== "gemini-3.8-flash-tts" || step?.type !== "user_input" || step.content?.[0]?.annotations?.[0]?.type !== "speech_metadata" || !["Sulafat", "Achird", "Aoede", "Puck", "Leda", "Kore", "Charon", "Gacrux"].includes(voice)) return refuse("Invalid request.");
  const text = step.content[0].text as string;
  said.push({ model: req.json.model, voice, text, instructions: step.content[0].annotations[0].style });
  const wav = writeWav({ rate: RATE, bytes: hum(text) });
  reply(res, 200, {
    id: "int_2", object: "interaction", model: req.json.model, status: "completed", created: "2026-12-23T12:00:00Z", updated: "2026-12-23T12:00:09Z",
    steps: [{ type: "model_output", content: [{ type: "audio", mime_type: "audio/wav", data: wav.toString("base64") }] }], usage: { total_input_tokens: 12, total_output_tokens: 80, total_tokens: 92 },
  });
  return true;
};
