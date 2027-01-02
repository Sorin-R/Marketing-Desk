import { GoogleGenAI } from "@google/genai";
import OpenAI, { toFile } from "openai";
import { type Quality, type Shape, shape } from "../../shared/pictures.ts";
import type { PictureModel } from "../../shared/types.ts";
import { LlmError, toLlmError } from "./errors.ts";
import { openai } from "./openai.ts";
import { heed } from "./stop.ts";
import type { Target } from "./types.ts";

export interface PictureFile {
  name: string;
  mime: string;
  bytes: Uint8Array;
}
export interface PictureRequest {
  prompt: string;
  shape: Shape;
  quality: Quality;
  /** Pictures to start from: photos of the owner, or the picture that should change. */
  sources: PictureFile[];
  signal: AbortSignal;
}
export interface PictureReply {
  bytes: Uint8Array;
  tokensIn: number;
  tokensOut: number;
  /** US dollars, from the tokens the provider reports. */
  cost: number;
  model: string;
}
interface Painter {
  defaultModel: string;
  models(t: Target, signal: AbortSignal): Promise<PictureModel[]>;
  about(model: string): PictureModel;
  paint(t: Target, req: PictureRequest): Promise<PictureReply>;
}

const TIMEOUT = 300_000;
const DECLINED = "The picture service declined this request. Describe the picture in other words, and leave out real people, brands of others and anything violent or intimate.";

/*
 * OpenAI. Prices and sizes: official price list and image guide, read on 23 December 2026.
 * Tokens cost the same for every current model: 5 for text in, 8 for pictures in, 30 for pictures out.
 */
const OPENAI_IN = 5, OPENAI_PICTURE_IN = 8, OPENAI_OUT = 30;
/** Dollars for one square picture. Other shapes cost about the same. */
const openaiCosts = (id: string): PictureModel["qualities"] => [
  { id: "draft", cost: /^gpt-image-2\.5/.test(id) ? 0.006 : 0.025 }, { id: "good", cost: 0.053 }, { id: "finest", cost: 0.211 },
];
const OPENAI_NOTES: Record<string, string> = {
  "gpt-image-2.6-sunburst": "newest, best for detail", "gpt-image-2.6-flare": "newest, faster", "gpt-image-2.5-sunburst": "detailed", "gpt-image-2.5-flare": "fast, cheap drafts",
};
const OPENAI_QUALITY = { draft: "low", good: "high", finest: "max" } as const;

const openaiPainter: Painter = {
  defaultModel: "gpt-image-2.6-sunburst",
  about: (id) => ({ id, note: OPENAI_NOTES[id] ?? "", qualities: openaiCosts(id) }),

  async models(t, signal) {
    const list = await openai.models(t, signal);
    // Older generations are switched off or about to be. A name with a date is a copy of the one without.
    return list.filter((m) => /^gpt-image-(?!1|2$|2-)/.test(m.id) && !/-\d{4}-\d{2}-\d{2}$/.test(m.id)).map((m) => this.about(m.id));
  },

  async paint(t, req) {
    // No automatic second try: a picture that was made but got lost on the way would be paid twice.
    const client = new OpenAI({ apiKey: t.apiKey || "none", baseURL: t.baseUrl, timeout: TIMEOUT, maxRetries: 0, organization: null, project: null });
    const { width, height } = shape(req.shape);
    const common = {
      model: t.model, prompt: req.prompt, size: `${width}x${height}`, quality: OPENAI_QUALITY[req.quality], n: 1,
      output_format: "jpeg" as const, output_compression: 85, background: "opaque" as const,
    };
    const image = await Promise.all(req.sources.map((s) => toFile(s.bytes, s.name, { type: s.mime })));
    const r = image.length ? await client.images.edit({ ...common, image }, { signal: req.signal }) : await client.images.generate(common, { signal: req.signal });
    const data = r.data?.[0]?.b64_json;
    if (!data) throw new LlmError("server", "The answer holds no picture.");
    const pictureIn = r.usage?.input_tokens_details?.image_tokens ?? 0;
    const tokensIn = r.usage?.input_tokens ?? 0;
    const tokensOut = r.usage?.output_tokens ?? 0;
    const cost = r.usage ? ((tokensIn - pictureIn) * OPENAI_IN + pictureIn * OPENAI_PICTURE_IN + tokensOut * OPENAI_OUT) / 1e6 : costOf(this.about(t.model), req.quality);
    return { bytes: Buffer.from(data, "base64"), tokensIn, tokensOut, cost, model: t.model };
  },
};

/** Google. Prices per million tokens (in, text out, picture out) and per picture: official price list, read on 23 December 2026. */
const GOOGLE: Record<string, { note: string; price: [number, number, number]; k1: number; k2?: number }> = {
  "gemini-nano-banana-3": { note: "newest", price: [1.5, 7.5, 30], k1: 0.034, k2: 0.051 },
  "gemini-nano-banana-2.1": { note: "", price: [1.5, 7.5, 30], k1: 0.034, k2: 0.051 },
  "gemini-3-pro-image": { note: "", price: [2, 12, 120], k1: 0.135, k2: 0.135 },
  "gemini-3.1-flash-image": { note: "", price: [0.5, 3, 60], k1: 0.067, k2: 0.101 },
  "gemini-3.1-flash-lite-image": { note: "fast", price: [0.25, 1.5, 30], k1: 0.034 },
};
/** A model that is newer than this app is counted at the highest known price, so that a spending limit still protects. */
const google = (id: string) => GOOGLE[id] ?? { note: "", price: [2, 12, 120] as [number, number, number], k1: 0.135, k2: 0.135 };
/** Google takes about 20 MB in one request, and the pictures grow by a third on the way. */
const GOOGLE_SOURCES = 14_000_000;

const googlePainter: Painter = {
  defaultModel: "gemini-nano-banana-3",
  about(id) {
    const g = google(id);
    return { id, note: g.note, qualities: [{ id: "good", cost: g.k1 }, ...(g.k2 ? [{ id: "finest" as const, cost: g.k2 }] : [])] };
  },

  async models(t, signal) {
    try {
      const ids: string[] = [];
      for await (const m of await googleClient(t).models.list({ config: { pageSize: 200, abortSignal: signal } })) ids.push((m.name ?? "").replace(/^models\//, ""));
      return ids.filter((id) => /nano-banana|^gemini-.*-image/.test(id) && !id.startsWith("gemini-2")).map((id) => this.about(id)).sort((a, b) => Number(b.id === this.defaultModel) - Number(a.id === this.defaultModel));
    } catch (e) {
      throw toLlmError(e, t.apiKey, signal);
    }
  },

  async paint(t, req) {
    if (req.sources.reduce((n, s) => n + s.bytes.length, 0) > GOOGLE_SOURCES) throw new LlmError("request", "", "Your photos are too large for Google. Together they can have 14 MB.");
    const g = google(t.model);
    const r = await heed(req.signal, googleClient(t).interactions.create(
      {
        model: t.model, store: false,
        input: [{ type: "text", text: req.prompt }, ...req.sources.map((s) => ({ type: "image" as const, mime_type: s.mime, data: Buffer.from(s.bytes).toString("base64") }))],
        response_format: { type: "image", aspect_ratio: shape(req.shape).ratio, image_size: req.quality === "finest" && g.k2 ? "2K" : "1K", mime_type: "image/jpeg" },
      },
      { fetchOptions: { signal: req.signal }, timeout: TIMEOUT, maxRetries: 0 },
    ));
    const u = r.usage;
    const tokensIn = u?.total_input_tokens ?? 0;
    const picture = u?.output_tokens_by_modality?.find((m) => m.modality === "image")?.tokens;
    const words = Math.max(0, (u?.total_output_tokens ?? 0) - (picture ?? 0)) + (u?.total_thought_tokens ?? 0);
    const cost = picture ? (tokensIn * g.price[0] + words * g.price[1] + picture * g.price[2]) / 1e6 : costOf(this.about(t.model), req.quality);
    const data = r.output_image?.data;
    // Google does not document how it reports a refusal here. It sends no picture, and sometimes a sentence about why.
    if (!data) throw new LlmError("output", r.output_text ?? r.errors?.[0]?.message ?? r.status, DECLINED);
    return { bytes: Buffer.from(data, "base64"), tokensIn, tokensOut: (picture ?? 0) + words, cost, model: t.model };
  },
};
const googleClient = (t: Target) => new GoogleGenAI({ apiKey: t.apiKey ?? "", httpOptions: { baseUrl: t.baseUrl, timeout: TIMEOUT } });

const PAINTERS: Record<string, Painter> = { openai: openaiPainter, gemini: googlePainter };
export const canPaint = (provider: string) => provider in PAINTERS;
export const painter = (provider: string): Painter => PAINTERS[provider]!;

export const costOf = (model: PictureModel, quality: Quality) => (model.qualities.find((q) => q.id === quality) ?? model.qualities.at(-1)!).cost;

/** One picture, with every problem explained for the owner. */
export async function paint(t: Target, req: PictureRequest): Promise<PictureReply> {
  try {
    return await painter(t.provider).paint(t, req);
  } catch (e) {
    const known = toLlmError(e, t.apiKey, req.signal);
    if ((e as { code?: unknown }).code === "moderation_blocked" || /moderation_blocked|safety system/i.test(known.detail)) throw new LlmError("output", known.detail, DECLINED);
    if (/must be verified|verify organization/i.test(known.detail)) {
      throw new LlmError("access", known.detail, "OpenAI first wants to check who you are before it makes pictures. Open platform.openai.com, go to Settings, Organization, General, and press Verify Organization. It can take some minutes until it works.");
    }
    if (known.kind === "timeout") throw new LlmError("timeout", known.detail, "The picture took too long. Try again, or choose a lower quality.");
    throw known;
  }
}
