import type http from "node:http";
import { crc32, deflateSync } from "node:zlib";
import { reply } from "./fake-services.ts";

/** Stand-ins for the picture services of OpenAI and Google. They keep the real rules and draw simple coloured pictures. */

/** A real PNG of any size: soft bands of one colour with a sun, so that shapes and crops can be seen on screen. */
export function drawing(width: number, height: number, seed = 0): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head.set([8, 2, 0, 0, 0], 8);
  const base = [[13, 107, 84], [176, 84, 40], [48, 86, 150], [130, 60, 120]][seed % 4]!;
  const pixels = Buffer.alloc((width * 3 + 1) * height);
  const sun = { x: width * 0.65, y: height * 0.35, r: Math.min(width, height) * 0.16 };
  for (let y = 0; y < height; y++) {
    const band = 0.55 + 0.45 * (Math.floor((y / height) * 8) / 8);
    for (let x = 0; x < width; x++) {
      const inside = (x - sun.x) ** 2 + (y - sun.y) ** 2 < sun.r ** 2;
      for (let c = 0; c < 3; c++) pixels[y * (width * 3 + 1) + 1 + x * 3 + c] = inside ? [250, 214, 120][c]! : Math.min(255, base[c]! * band + 60);
    }
  }
  return Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), chunk("IHDR", head), chunk("IDAT", deflateSync(pixels, { level: 1 })), chunk("IEND", Buffer.alloc(0))]);
}

type Req = { method: string; path: string; headers: http.IncomingHttpHeaders; body: string; json: any };
export interface Order { path: string; model: string; prompt: string; size: string; quality: string; pictures: { type: string; size: number }[] }

/**
 * OpenAI's picture service. Returns false for other addresses.
 * Words in the order steer it: "forbidden" is refused, "unverified" wants the owner checked, "broken" fails.
 */
export function openAiPictures(orders: Order[] = [], delay = 0): (req: Req, res: http.ServerResponse) => Promise<boolean> {
  return async (req, res) => {
    if (!/\/images\/(generations|edits)$/.test(req.path)) return false;
    const no = (message: string, status = 400, more: object = {}) => (reply(res, status, { error: { message, type: "invalid_request_error", ...more } }), true);
    if (req.headers.authorization?.includes("wrong")) return no("Incorrect API key provided", 401);
    const edit = req.path.endsWith("/edits");
    let f = req.json as Record<string, any>;
    const pictures: Order["pictures"] = [];
    if (edit) {
      const form = await new Response(Buffer.from(req.json as string, "latin1"), { headers: { "content-type": req.headers["content-type"]! } }).formData();
      f = Object.fromEntries([...form].filter(([, v]) => typeof v === "string"));
      for (const [name, v] of form) if (typeof v !== "string") {
        if (!/^image(\[\])?$/.test(name)) return no(`Unknown parameter: '${name}'.`);
        if (!["image/png", "image/jpeg", "image/webp"].includes(v.type)) return no(`Invalid file '${v.name}': unsupported mimetype ('${v.type}').`);
        pictures.push({ type: v.type, size: v.size });
      }
      if (!pictures.length || pictures.length > 16) return no("Between 1 and 16 images are needed.");
    }
    const allowed = ["model", "prompt", "size", "quality", "n", "output_format", "output_compression", "background", "moderation"];
    const strange = Object.keys(f).find((k) => !allowed.includes(k));
    if (strange) return no(`Unknown parameter: '${strange}'.`);
    if (!/^gpt-image-2\.[56]-(sunburst|flare)$/.test(f.model)) return no(`The model '${f.model}' does not exist or you do not have access to it.`, 404);
    const [w, h] = String(f.size).split("x").map(Number) as [number, number];
    if (!(w % 16 === 0 && h % 16 === 0 && Math.max(w, h) <= 3840 && w / h <= 3 && h / w <= 3 && w * h >= 655_360 && w * h <= 8_294_400)) return no(`Invalid size '${f.size}'.`);
    if (!["low", "medium", "high", "xhigh", "max", "auto"].includes(f.quality)) return no(`Invalid quality '${f.quality}'.`);
    if (typeof f.prompt !== "string" || !f.prompt || f.prompt.length > 32_000) return no("Invalid prompt.");
    if (/forbidden/i.test(f.prompt)) return no("Your request was rejected by the safety system.", 400, { type: "image_generation_user_error", code: "moderation_blocked" });
    if (/unverified/i.test(f.prompt)) return no(`Your organization must be verified to use the model \`${f.model}\`. Please go to: https://platform.openai.com/settings/organization/general and click on Verify Organization.`, 403);
    if (/broken/i.test(f.prompt) || (/failing wide/i.test(f.prompt) && w > h)) return no("The server had an error while processing your request.", 500);
    orders.push({ path: edit ? "edits" : "generations", model: f.model, prompt: f.prompt, size: f.size, quality: f.quality, pictures });
    if (delay) await new Promise((r) => setTimeout(r, delay));
    const out = { low: 824, medium: 1449, high: 1756, xhigh: 3122, max: 7024, auto: 1756 }[f.quality as "low"];
    const image_tokens = pictures.length * 1000;
    reply(res, 200, {
      created: 1, background: "opaque", output_format: "jpeg", quality: f.quality, size: f.size, data: [{ b64_json: drawing(w, h, orders.length - 1).toString("base64") }],
      usage: { input_tokens: 200 + image_tokens, input_tokens_details: { text_tokens: 200, image_tokens }, output_tokens: out, total_tokens: 200 + image_tokens + out },
    });
    return true;
  };
}

/** Google's newer service, where pictures are made. A refusal is an answer without a picture. */
export const googlePictures = (orders: any[] = []) => (req: Req, res: http.ServerResponse): void => {
  if (req.path.includes("/models")) return reply(res, 200, { models: [{ name: "models/gemini-3.5-flash" }, { name: "models/gemini-2.5-flash-image" }, { name: "models/gemini-3-pro-image" }, { name: "models/gemini-nano-banana-3" }] });
  if (!/^\/v1(beta)?\/interactions$/.test(req.path.split("?")[0]!)) return reply(res, 404, { error: { code: 404, message: `Not found: ${req.path}`, status: "NOT_FOUND" } });
  if (String(req.headers["x-goog-api-key"]).includes("wrong")) return reply(res, 400, { error: { code: 400, message: "API key not valid. Please pass a valid API key.", status: "INVALID_ARGUMENT" } });
  const f = req.json.response_format;
  const refuse = (message: string) => reply(res, 400, { error: { code: 400, message, status: "INVALID_ARGUMENT" } });
  if (f?.type !== "image" || !["1K", "2K", "4K"].includes(f.image_size) || !["1:1", "2:3", "3:2", "3:4", "4:3", "4:5", "5:4", "9:16", "16:9", "21:9"].includes(f.aspect_ratio)) return refuse("Invalid response_format.");
  if (req.json.store !== false) return refuse("The app must not leave pictures at Google.");
  orders.push(req.json);
  const blocked = /forbidden/i.test(req.json.input[0].text);
  const [w, h] = { "1:1": [1024, 1024], "4:5": [895, 1120], "9:16": [756, 1344], "16:9": [1344, 756], "2:3": [832, 1248] }[f.aspect_ratio as "1:1"]!;
  const content = blocked ? [{ type: "text", text: "I can't create that." }] : [{ type: "image", mime_type: "image/jpeg", data: drawing(w!, h!, orders.length).toString("base64") }];
  reply(res, 200, {
    id: "int_1", object: "interaction", model: req.json.model, status: "completed", created: "2026-12-23T12:00:00Z", updated: "2026-12-23T12:00:09Z", steps: [{ type: "model_output", content }],
    usage: { total_input_tokens: 300, total_output_tokens: blocked ? 10 : 1120, total_thought_tokens: 100, total_tokens: 1520, output_tokens_by_modality: blocked ? [{ modality: "text", tokens: 10 }] : [{ modality: "image", tokens: 1120 }] },
  });
};
