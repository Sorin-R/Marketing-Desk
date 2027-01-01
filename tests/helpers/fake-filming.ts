import type http from "node:http";
import { reply } from "./fake-services.ts";

/** Stand-ins for the services that make videos and music: Google, OpenRouter and Higgsfield. They keep the rules of the public documents. */
type Req = { method: string; path: string; headers: http.IncomingHttpHeaders; body: string; json: any };
export interface Studio {
  orders: { at: "google" | "openrouter" | "higgsfield" | "music"; body: any }[];
  /** The finished film, and the finished music. */
  film: Uint8Array;
  music: Uint8Array;
  /** How often "not yet" is said before a video is ready. */
  patience: number;
  /** Dollars that Higgsfield wants for a second. null: it does not know. */
  second: number | null;
  /** Requests for a file that came with a key of another service. */
  leaks: number;
  /** Google waits for this before it answers. */
  gate?: Promise<unknown>;
  down?: boolean;
}
export const studio = (film: Uint8Array, more: Partial<Studio> = {}): Studio => ({ orders: [], film, music: mp3(30), patience: 0, second: 0.1, leaks: 0, ...more });

/** An MP3 that is as long as it says: 192 kbit, 48 kHz. */
export function mp3(seconds: number): Uint8Array {
  const b = Buffer.alloc(seconds * 24_000);
  for (let at = 0; at + 576 <= b.length; at += 576) b.set([0xff, 0xfb, 0xb4, 0x00], at);
  return b;
}

const MODELS = [
  { id: "google/gemini-omni-1.2-flash", name: "Google: Gemini Omni 1.2 Flash", supported_durations: [3, 5, 8, 10, 15], supported_resolutions: ["720p", "1080p", "4K", "360p"], supported_aspect_ratios: ["16:9", "9:16"], supported_frame_images: ["first_frame"], supported_tasks: ["generate"], supported_qualities: null, generate_audio: true, required_input_modalities: ["text"], pricing_skus: { duration_seconds_with_audio: "0.104256", duration_seconds_with_audio_4k: "0.208512", duration_seconds_with_audio_360p: "0.023172", duration_seconds_with_audio_720p: "0.069504" } },
  { id: "bytedance/seedance-2.6", name: "ByteDance: Seedance 2.6", supported_durations: [-1, 5, 10], supported_resolutions: ["720p"], supported_aspect_ratios: ["16:9", "9:16"], supported_frame_images: ["first_frame"], supported_tasks: null, supported_qualities: null, generate_audio: true, required_input_modalities: ["text"], pricing_skus: { video_tokens: "0.0000117" } },
  { id: "runway/gen-4.5", name: "Runway: Gen-4.5", supported_durations: [5, 10], supported_resolutions: ["720p"], supported_aspect_ratios: ["16:9", "9:16"], supported_frame_images: [], supported_tasks: null, supported_qualities: null, generate_audio: false, required_input_modalities: [], pricing_skus: { cents_per_second_output: "12" } },
  { id: "heygen/heygen-avatar-6", name: "HeyGen: Avatar 6", supported_durations: null, supported_resolutions: ["1080p"], supported_aspect_ratios: null, supported_frame_images: null, supported_tasks: null, supported_qualities: null, generate_audio: false, required_input_modalities: ["audio"], pricing_skus: { duration_seconds_1080p: "0.1" } },
];

/** Returns false for other addresses. Words in the order steer it: "forbidden" is refused, "broken" fails. */
export const filming = (s: Studio) => async (req: Req, res: http.ServerResponse): Promise<boolean> => {
  const path = req.path.split("?")[0]!, self = `http://${req.headers.host}`, key = String(req.headers.authorization ?? "");
  const no = (status: number, body: unknown) => (reply(res, status, body), true);
  const file = (bytes: Uint8Array) => { res.writeHead(200, { "content-type": "video/mp4" }); res.end(bytes); return true; };
  if (s.down) { res.destroy(); return true; }

  // Google
  const google = (status: number, message: string) => no(status, { error: { code: status, message, status: "INVALID_ARGUMENT" } });
  if (path === "/v1beta/models") return String(req.headers["x-goog-api-key"]).includes("wrong") ? google(400, "API key not valid. Please pass a valid API key.") : no(200, { models: [{ name: "models/gemini-3.5-flash" }, { name: "models/gemini-omni-1.2-flash" }, { name: "models/gemini-omni-9-giant" }] });
  if (path === "/v1beta/interactions") {
    const b = req.json;
    if (b.store !== false) return google(400, "The app must leave nothing at Google.");
    if (/^lyria-/.test(b.model)) {
      if (typeof b.input !== "string" || b.response_format) return google(400, "Unknown field.");
      s.orders.push({ at: "music", body: b });
      if (/forbidden/.test(b.input)) return google(400, "prohibited_content");
      return no(200, { id: "m", object: "interaction", model: b.model, status: "completed", steps: [{ type: "model_output", content: [{ type: "audio", mime_type: "audio/mpeg", data: Buffer.from(s.music).toString("base64") }] }] });
    }
    const f = b.response_format, words = b.input.find((x: any) => x.type === "text")?.text ?? "";
    if (b.model !== "gemini-omni-1.2-flash") return google(404, "Unknown model");
    if (f?.type !== "video" || !["16:9", "9:16"].includes(f.aspect_ratio) || !["360p", "720p", "1080p", "4k"].includes(f.resolution) || !/^([3-9]|1[0-5])s$/.test(f.duration)) return google(400, "Invalid response format.");
    s.orders.push({ at: "google", body: b });
    await s.gate;
    if (/broken/.test(words)) return google(500, "Internal error");
    const blocked = /forbidden/.test(words);
    const tokens = parseInt(f.duration) * 5792;
    return no(200, {
      id: "v", object: "interaction", model: b.model, status: "completed", steps: blocked ? [] : [{ type: "model_output", content: [{ type: "video", mime_type: "video/mp4", data: Buffer.from(s.film).toString("base64") }] }],
      usage: { total_input_tokens: 100, total_output_tokens: blocked ? 0 : tokens, output_tokens_by_modality: blocked ? [] : [{ modality: "video", tokens }] },
    });
  }

  // OpenRouter
  const router = (status: number, message: string) => no(status, { error: { code: status, message } });
  if (path.startsWith("/api/v1/videos")) {
    if (key.includes("wrong")) return router(401, "User not found.");
    if (path === "/api/v1/videos/models") return no(200, { data: MODELS });
    if (path === "/api/v1/videos") {
      const b = req.json, m = MODELS.find((x) => x.id === b.model);
      const strange = Object.keys(b).find((k) => !["model", "prompt", "duration", "resolution", "aspect_ratio", "generate_audio", "quality", "frame_images"].includes(k));
      if (strange || !m || !m.supported_durations?.includes(b.duration) || !m.supported_resolutions.includes(b.resolution) || !m.supported_aspect_ratios?.includes(b.aspect_ratio)) return router(400, `Invalid request ${strange ?? ""}`);
      if (b.generate_audio && !m.generate_audio) return router(400, "No audio");
      if (b.frame_images && !(b.frame_images.length === 1 && b.frame_images[0].frame_type === "first_frame" && /^data:image\/(png|jpeg|webp);base64,/.test(b.frame_images[0].image_url.url))) return router(400, "Invalid frame");
      if (/penniless/.test(b.prompt)) return router(402, "Insufficient credits");
      s.orders.push({ at: "openrouter", body: b });
      if (/vanish/.test(b.prompt)) { res.destroy(); return true; }
      return no(202, { id: `job${s.orders.length}`, polling_url: `${self}/api/v1/videos/job${s.orders.length}`, status: "pending" });
    }
    const [, job, content] = /^\/api\/v1\/videos\/(job\d+)(\/content)?$/.exec(path) ?? [];
    if (!job) return router(404, "Not found");
    if (content) return file(s.film);
    const order = s.orders[+job.slice(3) - 1]!.body;
    if (s.patience-- > 0) return no(200, { id: job, status: "in_progress", status_detail: "generating" });
    if (/forbidden/.test(order.prompt)) return no(200, { id: job, status: "failed", error: "Content policy violation" });
    if (/broken/.test(order.prompt)) return no(200, { id: job, status: "failed", error: "Provider error" });
    return no(200, { id: job, status: "completed", unsigned_urls: [`${self}/api/v1/videos/${job}/content?index=0`], usage: { cost: 0.31, is_byok: false } });
  }

  // Higgsfield
  if (path === "/upload" || path === "/cdn/film.mp4") {
    if (key) s.leaks++;
    return path === "/upload" ? (req.method === "PUT" && req.headers["x-amz-tagging"] === "retention=temporary" ? (reply(res, 200, {}), true) : no(403, {})) : file(s.film);
  }
  if (!/^\/(estimate|requests|files|alibaba|kling-video|bytedance|minimax)\//.test(path)) return false;
  if (key !== "Key my-id:my-secret") return no(401, { detail: "Invalid credentials" });
  if (path === "/files/generate-upload-url") return no(200, { public_url: "https://cdn.example.com/input/soup.png", upload_url: `${self}/upload`, content_type: req.json.content_type, upload_headers: { "Content-Type": req.json.content_type, "x-amz-tagging": "retention=temporary" } });
  const status = /^\/requests\/job(\d+)\/status$/.exec(path);
  if (status) {
    const order = s.orders[+status[1]! - 1]!.body;
    if (s.patience-- > 0) return no(200, { status: "queued", request_id: `job${status[1]}` });
    if (/forbidden/.test(order.prompt)) return no(200, { status: "nsfw", request_id: `job${status[1]}` });
    return no(200, { status: "completed", request_id: `job${status[1]}`, video: { url: `${self}/cdn/film.mp4` } });
  }
  const b = req.json, asks = path.startsWith("/estimate/"), model = path.replace(/^\/estimate/, "");
  const fits = /-to-video$/.test(model) && model.endsWith("/image-to-video") === !!b.image_url && (!/kling|minimax/.test(model) || !("generate_audio" in b)) && !(/kling|seedance/.test(model) && b.image_url && "aspect_ratio" in b);
  if (!fits) return no(422, { detail: [{ msg: "Extra inputs are not permitted" }] });
  if (asks) return s.second === null ? no(404, { detail: "Model not found" }) : no(200, { usd: (s.second * b.duration).toFixed(3) });
  if (/penniless/.test(b.prompt)) return no(403, { detail: "Insufficient balance" });
  s.orders.push({ at: "higgsfield", body: { ...b, path: model } });
  return no(200, { status: "queued", request_id: `job${s.orders.length}`, status_url: "", cancel_url: "" });
};
