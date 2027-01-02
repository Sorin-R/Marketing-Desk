import { GoogleGenAI } from "@google/genai";
import { LENGTHS, RATIO, type ShotModel, type ShotShape } from "../../shared/shots.ts";
import { LlmError, toLlmError } from "./errors.ts";
import { heed } from "./stop.ts";
import type { Target } from "./types.ts";

/** Services that make videos. Rules and prices: their public documents, read on 31 December 2026. */
export interface FilmOrder {
  prompt: string;
  shape: ShotShape;
  seconds: number;
  size: string;
  photo: { mime: string; bytes: Uint8Array } | null;
}
export type Price = Omit<FilmOrder, "prompt" | "photo"> & { photo: boolean };
interface Done { film: ReadableStream<Uint8Array>; /** null: as much as was expected. */ cost: number | null; tokensIn: number; tokensOut: number }
export type Look = { state: "wait" } | { state: "failed"; error: string; blocked: boolean } | ({ state: "done" } & Done);
/** "job": its number at the service, where it is asked for later. */
export type Begun = { job: string } | ({ job: null } & Done);

interface Filmer {
  defaultModel: string;
  /** Only models whose price is known before anything is ordered. */
  models(t: Target, net: typeof fetch, signal: AbortSignal): Promise<ShotModel[]>;
  /** Dollars. Nothing is made for this. */
  price(t: Target, net: typeof fetch, o: Price, signal: AbortSignal): Promise<number>;
  /** "agree" gets the price once more, now for exactly this order, and stops it by throwing. */
  begin(t: Target, net: typeof fetch, o: FilmOrder, agree: (price: number) => void, signal: AbortSignal): Promise<Begun>;
  look?(t: Target, net: typeof fetch, job: string, signal: AbortSignal): Promise<Look>;
}

const BLOCKED = "The service did not want to make this video. It has rules about people, children, known names and brands. Describe it in other words, or use another photo.";
const lengthsIn = (from: number, to: number) => LENGTHS.filter((n) => n >= from && n <= to);
const NO_PRICE = "This model does not say its price, so nothing was ordered. Choose another model in Settings, AI models.";

/** A request with an answer in JSON. A refusal becomes an error with its status. */
async function ask<T>(net: typeof fetch, url: string, init: RequestInit): Promise<T> {
  const r = await net(url, { redirect: "error", ...init });
  const text = await r.text();
  let body: any = null;
  try { body = JSON.parse(text); } catch { /* a page of a proxy, or nothing at all */ }
  if (r.ok && body !== null) return body as T;
  const said = body?.error?.message ?? body?.detail?.message ?? body?.detail ?? body?.error ?? text.slice(0, 300);
  throw Object.assign(new Error(typeof said === "string" ? said : JSON.stringify(said)), { status: r.ok ? 502 : r.status });
}
async function download(net: typeof fetch, url: string, init: RequestInit): Promise<ReadableStream<Uint8Array>> {
  const r = await net(url, init);
  if (!r.ok || !r.body) throw Object.assign(new Error(`The finished video could not be fetched (${r.status}).`), { status: r.status });
  return r.body;
}
const json = (value: unknown) => ({ method: "POST", body: JSON.stringify(value) });
const base64 = (b: Uint8Array) => Buffer.from(b).toString("base64");

/** Google. Dollars for a second, by size. */
const OMNI: Record<string, { name: string; second: Record<string, number> }> = {
  "gemini-omni-1.2-flash": { name: "Gemini Omni 1.2 Flash", second: { "360p": 0.023172, "720p": 0.069504, "1080p": 0.104256, "4K": 0.208512 } },
};
/** The whole answer comes in one piece, when the video is ready. */
const GOOGLE_WAITS = 15 * 60_000;
const google: Filmer = {
  defaultModel: "gemini-omni-1.2-flash",
  async models(t, _, signal) {
    const ids: string[] = [];
    for await (const m of await client(t).models.list({ config: { pageSize: 200, abortSignal: signal } })) ids.push((m.name ?? "").replace(/^models\//, ""));
    return ids.flatMap((id) => (OMNI[id] ? [{ id, name: OMNI[id].name, lengths: lengthsIn(3, 15), sizes: Object.keys(OMNI[id].second), shapes: ["story", "wide"], photo: true, sound: true }] : []));
  },
  async price(t, _, o) {
    const second = OMNI[t.model]?.second[o.size];
    if (second === undefined) throw new LlmError("request", "", NO_PRICE);
    return second * o.seconds;
  },
  async begin(t, net, o, agree, signal) {
    agree(await this.price(t, net, { ...o, photo: !!o.photo }, signal));
    const r = await heed(signal, client(t).interactions.create(
      {
        model: t.model, store: false,
        input: [...(o.photo ? [{ type: "image" as const, mime_type: o.photo.mime, data: base64(o.photo.bytes) }] : []), { type: "text", text: o.prompt }],
        response_format: { type: "video", aspect_ratio: RATIO[o.shape], resolution: o.size === "4K" ? "4k" : o.size, duration: `${o.seconds}s` },
      } as never,
      { fetchOptions: { signal }, timeout: GOOGLE_WAITS, maxRetries: 0 },
    )) as unknown as Omni;
    const data = r.output_video?.data ?? r.steps?.flatMap((s) => s.content ?? []).find((c) => c.type === "video" && c.data)?.data;
    if (!data) throw new LlmError("output", r.output_text ?? r.errors?.[0]?.message ?? r.status ?? "", BLOCKED);
    const made = r.usage?.output_tokens_by_modality?.find((m) => m.modality === "video")?.tokens;
    const [tokensIn, tokensOut] = [r.usage?.total_input_tokens ?? 0, r.usage?.total_output_tokens ?? made ?? 0];
    return { job: null, film: new Blob([Buffer.from(data, "base64")]).stream() as ReadableStream<Uint8Array>, cost: made ? (tokensIn * 1.5 + made * 12) / 1e6 : null, tokensIn, tokensOut };
  },
};
interface Omni {
  status?: string; output_text?: string; errors?: { message?: string }[]; output_video?: { data?: string }; steps?: { content?: { type: string; data?: string }[] }[];
  usage?: { total_input_tokens?: number; total_output_tokens?: number; output_tokens_by_modality?: { modality: string; tokens: number }[] };
}
/** Videos and music are only in this version of Google's service. */
export const client = (t: Target, timeout = GOOGLE_WAITS) => new GoogleGenAI({ apiKey: t.apiKey ?? "", apiVersion: "v1beta", httpOptions: { baseUrl: t.baseUrl, timeout } });

interface Listed {
  id: string; name: string; supported_durations: number[] | null; supported_resolutions: string[] | null; supported_aspect_ratios: string[] | null; supported_frame_images: string[] | null;
  supported_tasks: string[] | null; supported_qualities: string[] | null; generate_audio: boolean | null; required_input_modalities?: string[] | null; pricing_skus: Record<string, string> | null;
}
/**
 * Dollars for one video. The names of the prices differ from model to model. Those by tokens cannot be known before, so their models are left out.
 * Some models cost more for long videos: the higher price counts, so that nobody pays more than was shown.
 */
export function routerPrice(m: Pick<Listed, "pricing_skus" | "supported_qualities">, o: Price): number | null {
  const p = m.pricing_skus ?? {}, size = o.size.toLowerCase();
  const first = (keys: string[]) => { const k = keys.find((x) => Number.isFinite(parseFloat(p[x] ?? ""))); return k === undefined ? null : parseFloat(p[k]!); };
  const best = m.supported_qualities?.includes("high") ? "high_" : "";
  const dollars = first([`duration_seconds_with_audio_${size}`, "duration_seconds_with_audio", `duration_seconds_${size}`, "duration_seconds", `video_output_seconds_${size}`, "video_output_seconds"]);
  const cents = first([`cents_per_second_output_${best}${size}`, `cents_per_second_output_${size}`, "cents_per_second_output", `cents_per_video_output_second_${size}`, "cents_per_video_output_second"]);
  const long = first([`long_duration_seconds_${size}`]) ?? 0;
  const second = dollars ?? (cents === null ? null : cents / 100);
  if (second === null) return null;
  const least = (first(["minimum_cents_per_generation"]) ?? 0) / 100;
  return Math.max(least, Math.max(second, long) * o.seconds) + (o.photo ? (first(["cents_per_image_input"]) ?? 0) / 100 : 0);
}
const shapesOf = (m: Listed): ShotShape[] => (["story", "wide"] as const).filter((s) => m.supported_aspect_ratios?.includes(RATIO[s]));
const pixels = (size: string) => (/k$/i.test(size) ? parseFloat(size) * 540 : parseFloat(size));
const fromWords = (m: Listed) =>
  (m.supported_tasks?.includes("generate") ?? true) && (m.required_input_modalities ?? []).every((x) => x === "text") && shapesOf(m).length > 0 && LENGTHS.some((n) => m.supported_durations?.includes(n)) && !!m.supported_resolutions?.length;

const listed = async (t: Target, net: typeof fetch, signal: AbortSignal) => (await ask<{ data: Listed[] }>(net, `${t.baseUrl}/videos/models`, { headers: bearer(t), signal })).data;
const bearer = (t: Target) => ({ authorization: `Bearer ${t.apiKey ?? ""}`, "content-type": "application/json" });
const openrouter: Filmer = {
  defaultModel: "google/gemini-omni-1.2-flash",
  async models(t, net, signal) {
    return (await listed(t, net, signal)).filter(fromWords).flatMap((m): ShotModel[] => {
      const sizes = m.supported_resolutions!.filter((size) => routerPrice(m, { size, seconds: 5, shape: "wide", photo: false }) !== null).sort((a, b) => pixels(a) - pixels(b));
      return sizes.length ? [{ id: m.id, name: m.name, lengths: LENGTHS.filter((n) => m.supported_durations!.includes(n)), sizes, shapes: shapesOf(m), photo: !!m.supported_frame_images?.includes("first_frame"), sound: m.generate_audio }] : [];
    });
  },
  async price(t, net, o, signal) {
    const m = (await listed(t, net, signal)).find((x) => x.id === t.model);
    if (!m) throw new LlmError("model");
    const price = routerPrice(m, o);
    if (price === null) throw new LlmError("request", "", NO_PRICE);
    return price;
  },
  async begin(t, net, o, agree, signal) {
    const m = (await listed(t, net, signal)).find((x) => x.id === t.model);
    const price = m && routerPrice(m, { ...o, photo: !!o.photo });
    if (price == null) throw new LlmError("model");
    agree(price);
    const r = await ask<{ id: string }>(net, `${t.baseUrl}/videos`, {
      ...json({
        model: t.model, prompt: o.prompt, duration: o.seconds, resolution: o.size, aspect_ratio: RATIO[o.shape],
        ...(m!.generate_audio && { generate_audio: true }), ...(m!.supported_qualities?.includes("high") && { quality: "high" }),
        ...(o.photo && { frame_images: [{ type: "image_url", image_url: { url: `data:${o.photo.mime};base64,${base64(o.photo.bytes)}` }, frame_type: "first_frame" }] }),
      }),
      headers: bearer(t), signal,
    });
    return { job: r.id };
  },
  async look(t, net, job, signal) {
    const at = `${t.baseUrl}/videos/${encodeURIComponent(job)}`;
    const r = await ask<{ status: string; error?: string; unsigned_urls?: string[]; usage?: { cost?: number } }>(net, at, { headers: bearer(t), signal });
    if (["failed", "cancelled", "expired"].includes(r.status)) return { state: "failed", error: r.error ?? r.status, blocked: /policy|moderat|safety|prohibit/i.test(r.error ?? "") };
    if (r.status !== "completed") return { state: "wait" };
    // The key goes to OpenRouter and to nobody else.
    const given = r.unsigned_urls?.[0], own = given && URL.canParse(given) && new URL(given).origin === new URL(t.baseUrl).origin ? given : `${at}/content?index=0`;
    return { state: "done", film: await download(net, own, { headers: { authorization: `Bearer ${t.apiKey ?? ""}` }, redirect: "error", signal }), cost: r.usage?.cost ?? null, tokensIn: 0, tokensOut: 0 };
  },
};

/** Higgsfield. It has no list of models to ask for, so they stand here. What they cost, its own price service says for each order. */
interface House extends ShotModel { /** Dollars for a second where its documents name them. */ second?: Record<string, number>; silent?: true; ratioWithPhoto?: true }
const HOUSE: House[] = [
  { id: "alibaba/wan-3.0-prime", name: "Wan 3.0 Prime", lengths: lengthsIn(3, 30), sizes: ["480p", "720p", "1080p"], shapes: ["story", "wide"], photo: true, sound: true, ratioWithPhoto: true },
  { id: "kling-video/v4.5-preview", name: "Kling 4.5 Preview", lengths: lengthsIn(3, 30), sizes: ["480p", "1080p"], shapes: ["story", "wide"], photo: true, followsPhoto: true, sound: null, second: { "480p": 0.049, "1080p": 0.197 }, silent: true },
  { id: "bytedance/seedance-2.5", name: "Seedance 2.5", lengths: lengthsIn(4, 30), sizes: ["480p", "720p", "1080p"], shapes: ["story", "wide"], photo: true, followsPhoto: true, sound: true },
  { id: "minimax/h3", name: "MiniMax H3", lengths: lengthsIn(5, 15), sizes: ["2K"], shapes: ["story", "wide"], photo: true, followsPhoto: true, sound: null, silent: true },
];
const plain = ({ second: _, silent: __, ratioWithPhoto: ___, ...m }: House): ShotModel => m;
const house = (id: string): House => { const m = HOUSE.find((x) => x.id === id); if (!m) throw new LlmError("model"); return m; };
const pair = (t: Target) => ({ authorization: `Key ${t.apiKey ?? ""}`, "content-type": "application/json" });
const houseOrder = (m: House, o: Omit<FilmOrder, "photo">, photo: string | null) => ({
  prompt: o.prompt, duration: o.seconds, resolution: o.size, ...((!photo || m.ratioWithPhoto) && { aspect_ratio: RATIO[o.shape] }), ...(!m.silent && { generate_audio: true }), ...(photo && { image_url: photo }),
});
async function houseCosts(t: Target, net: typeof fetch, m: House, o: Omit<FilmOrder, "photo">, photo: string | null, signal: AbortSignal): Promise<number> {
  try {
    const r = await ask<{ usd?: string | number }>(net, `${t.baseUrl}/estimate/${m.id}/${photo ? "image" : "text"}-to-video`, { ...json(houseOrder(m, o, photo)), headers: pair(t), signal });
    const usd = Number(r.usd);
    if (r.usd !== undefined && r.usd !== "" && Number.isFinite(usd) && usd >= 0) return usd;
  } catch (e) {
    // Its price service may not know every model. A wrong key and an empty account are real answers.
    if (![400, 404, 422].includes((e as { status?: number }).status ?? 0)) throw e;
  }
  const second = m.second?.[o.size];
  if (second === undefined) throw new LlmError("request", "", "Higgsfield did not say what this video costs, so nothing was ordered. Choose Kling 4.5 in Settings, AI models, or try again later.");
  return second * o.seconds;
}
const higgsfield: Filmer = {
  defaultModel: "alibaba/wan-3.0-prime",
  // Its key is tried by asking for a price.
  async models(t, net, signal) {
    await houseCosts(t, net, house("kling-video/v4.5-preview"), { prompt: "Waves at the sea.", shape: "wide", seconds: 5, size: "480p" }, null, signal);
    return HOUSE.map(plain);
  },
  // Before the photo is at Higgsfield, the price is that of a video from words. The order itself is checked once more.
  price: (t, net, o, signal) => houseCosts(t, net, house(t.model), { ...o, prompt: "A video for a business." }, null, signal),
  async begin(t, net, o, agree, signal) {
    const m = house(t.model);
    let photo: string | null = null;
    if (o.photo) {
      const place = await ask<{ public_url: string; upload_url: string; upload_headers: Record<string, string> }>(net, `${t.baseUrl}/files/generate-upload-url`, { ...json({ content_type: o.photo.mime }), headers: pair(t), signal });
      const sent = await net(place.upload_url, { method: "PUT", headers: place.upload_headers, body: Buffer.from(o.photo.bytes), signal });
      if (!sent.ok) throw Object.assign(new Error(`Higgsfield did not take the photo (${sent.status}).`), { status: sent.status });
      photo = place.public_url;
    }
    agree(await houseCosts(t, net, m, o, photo, signal));
    const r = await ask<{ request_id: string }>(net, `${t.baseUrl}/${m.id}/${photo ? "image" : "text"}-to-video`, { ...json(houseOrder(m, o, photo)), headers: pair(t), signal });
    return { job: r.request_id };
  },
  async look(t, net, job, signal) {
    const r = await ask<{ status: string; error?: string; video?: { url?: string } }>(net, `${t.baseUrl}/requests/${encodeURIComponent(job)}/status`, { headers: pair(t), signal });
    if (r.status === "nsfw") return { state: "failed", error: "nsfw", blocked: true };
    if (["failed", "canceled"].includes(r.status)) return { state: "failed", error: r.error ?? r.status, blocked: false };
    if (r.status !== "completed") return { state: "wait" };
    const url = r.video?.url;
    if (!url || !URL.canParse(url) || (new URL(url).protocol !== "https:" && new URL(url).origin !== new URL(t.baseUrl).origin)) return { state: "failed", error: "There is no video in the answer.", blocked: false };
    // The file lies at another address, which must not see the key.
    return { state: "done", film: await download(net, url, { signal }), cost: null, tokensIn: 0, tokensOut: 0 };
  },
};

const FILMERS: Record<string, Filmer> = { gemini: google, openrouter, higgsfield };
export const canFilm = (provider: string) => provider in FILMERS;
export const filmer = (provider: string): Filmer => FILMERS[provider]!;
export const refused = (l: Extract<Look, { state: "failed" }>) => (l.blocked ? BLOCKED : `The service could not make this video. It said: ${l.error.slice(0, 300)}`);

/** Every problem explained for the owner. */
export function filmError(e: unknown, t: Target, signal: AbortSignal): LlmError {
  const known = toLlmError(e, t.apiKey, signal);
  if (known.message === BLOCKED) return known;
  if (/safety|policy|moderat|prohibited|sensitive|blocked/i.test(known.detail) && ["request", "access", "output"].includes(known.kind)) return new LlmError("output", known.detail, BLOCKED);
  if (t.provider === "higgsfield") {
    if (known.kind === "auth") return new LlmError("auth", known.detail, "Higgsfield did not accept the key. Create a new one on its website, press Copy API key there, and paste all of it here.");
    if (["access", "credit"].includes(known.kind) && /balance|credit|fund/i.test(known.detail)) return new LlmError("credit", known.detail, "Your Higgsfield account has too little money for this video. Add some on its website. A plan for its website does not count here.");
  }
  if (known.kind === "timeout") return new LlmError("timeout", known.detail, "The service took too long.");
  return known;
}
