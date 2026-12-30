/** Draws any moment of a video. The preview and the finished file both come from here, so they cannot differ. */
import { shape, shapeOf } from "../../shared/pictures.ts";
import type { MediaItem } from "../../shared/types.ts";
import { type Fit, frame, inkOn, MELT, type Scene, type Timed, type VideoPlan } from "../../shared/videos.ts";
import { mediaUrl } from "../posts.tsx";

/** A picture that is ready to be drawn, with a soft copy of it that fills the space beside it. */
export interface Ready { image: ImageBitmap | OffscreenCanvas; readonly soft: OffscreenCanvas }
/** Pictures by their number. Films by the name of their scene, because each scene shows another moment. */
export type Pictures = Map<number | string, Ready>;
export type Pen = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

export const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, "Noto Sans", sans-serif';
const smooth = (x: number) => { const t = Math.min(1, Math.max(0, x)); return t * t * (3 - 2 * t); };

/** Of a picture with several shapes, the one that suits this video best. */
export function versionFor(item: MediaItem, plan: Pick<VideoPlan, "frame">): MediaItem {
  const wanted = shape(plan.frame);
  const off = (m: MediaItem) => (m.width && m.height ? Math.abs(Math.log(m.width / m.height / (wanted.width / wanted.height))) : 9);
  return [item, ...item.versions].reduce((a, b) => (shapeOf(b) === plan.frame && shapeOf(a) !== plan.frame) || off(b) < off(a) ? b : a);
}

export async function loadPicture(item: MediaItem): Promise<Ready> {
  const response = await fetch(mediaUrl(item));
  if (!response.ok) throw new Error(`The picture ${item.name} could not be opened.`);
  const file = await response.blob();
  const image = await createImageBitmap(file).catch(() => { throw new Error(`The picture ${item.name} could not be opened.`); });
  // A photo from a good camera would fill the memory. Nobody sees more than this in a video.
  const much = Math.max(image.width, image.height) / 2600;
  return prepare(much > 1 ? copyOf(image, image.width / much, image.height / much).transferToImageBitmap() : image);
}

function copyOf(from: ImageBitmap | OffscreenCanvas, width: number, height: number): OffscreenCanvas {
  const out = new OffscreenCanvas(Math.round(width), Math.round(height));
  const c = out.getContext("2d")!;
  c.imageSmoothingQuality = "high";
  c.drawImage(from, 0, 0, out.width, out.height);
  return out;
}

/** The soft copy is made when it is needed for the first time: many pictures fill the screen without it. */
export function prepare(image: ImageBitmap | OffscreenCanvas): Ready {
  let soft: OffscreenCanvas | null = null;
  return { image, get soft() { return (soft ??= blurred(image)); } };
}

function blurred(image: ImageBitmap | OffscreenCanvas): OffscreenCanvas {
  // Very small, and then larger in small steps: a blur that every browser can do. Each step rounds off the corners of the one before.
  const longest = Math.max(image.width, image.height);
  let soft = copyOf(image, Math.max(4, (20 * image.width) / longest), Math.max(4, (20 * image.height) / longest));
  while (Math.max(soft.width, soft.height) < 500) soft = copyOf(soft, soft.width * 1.5, soft.height * 1.5);
  return soft;
}

export const drawAt = (c: Pen, from: ImageBitmap | OffscreenCanvas, w: number, h: number, scale: number, x = w / 2, y = h / 2) =>
  c.drawImage(from, x - (from.width * scale) / 2, y - (from.height * scale) / 2, from.width * scale, from.height * scale);

/** Filling the screen is right as long as not much of the picture gets lost. */
const fills = (p: Ready, w: number, h: number, fit: Fit) => fit === "fill" || (fit === "auto" && Math.min(p.image.width / p.image.height / (w / h), (w / h) / (p.image.width / p.image.height)) > 0.72);

/** A little lighter or darker. */
const towards = (colour: string, to: number, much: number) => `rgb(${(colour.slice(1).match(/../g) ?? []).map((x) => Math.round(parseInt(x, 16) * (1 - much) + to * much)).join(" ")})`;

export function ground(c: Pen, w: number, h: number, colour: string) {
  const g = c.createLinearGradient(0, 0, w * 0.4, h);
  g.addColorStop(0, towards(colour, 255, 0.1));
  g.addColorStop(1, towards(colour, 0, 0.14));
  c.fillStyle = g;
  c.fillRect(0, 0, w, h);
}

/** Words with the signs that belong to them, and the spaces between them. Also for languages that write without spaces. */
function pieces(text: string): string[] {
  const out: string[] = [];
  for (const { segment } of new Intl.Segmenter(undefined, { granularity: "word" }).segment(text)) {
    const last = out.at(-1);
    const opens = last !== undefined && /[\p{Ps}\p{Pi}¿¡"']$/u.test(last) && !/[\p{L}\p{N}]/u.test(last);
    if (last !== undefined && last.trim() && segment.trim() && (opens || !/[\p{L}\p{N}\p{Ps}\p{Pi}\p{Emoji_Presentation}]/u.test(segment))) out[out.length - 1] = last + segment;
    else out.push(segment);
  }
  return out;
}

/** Lines that are not wider than `most`. */
function wrap(c: Pen, text: string, most: number): string[] {
  const out: string[] = [];
  for (const part of text.trim().split(/\s*\n\s*/)) {
    let line = "";
    for (const piece of pieces(part)) {
      const longer = line + piece;
      if (!line.trim() || c.measureText(longer.trimEnd()).width <= most) line = longer;
      else { out.push(line.trim()); line = piece.trimStart(); }
      // One very long word, such as a web address, is broken anywhere.
      while (c.measureText(line.trimEnd()).width > most && line.length > 1) {
        let n = line.length - 1;
        while (n > 1 && c.measureText(line.slice(0, n)).width > most) n--;
        out.push(line.slice(0, n));
        line = line.slice(n);
      }
    }
    if (line.trim()) out.push(line.trim());
  }
  return out;
}

const evened = new Map<string, string[]>();
/** The same number of lines, as equal in length as possible, so that no word stands alone. Remembered, because every picture of the film asks again. */
function even(c: Pen, text: string, lines: string[], most: number): string[] {
  if (lines.length < 2) return lines;
  const key = `${c.font}|${most}|${text}`;
  const known = evened.get(key);
  if (known) return known;
  let low = Math.max(...pieces(text).map((p) => c.measureText(p.trim()).width));
  let high = most;
  let best = lines;
  while (high - low > 4) {
    const middle = (low + high) / 2;
    const now = wrap(c, text, middle);
    if (now.length <= lines.length) { best = now; high = middle; } else low = middle;
  }
  if (evened.size > 200) evened.clear();
  evened.set(key, best);
  return best;
}

export interface Block { lines: string[]; size: number; step: number; width: number; height: number }
/** Words as large as they can be in this space. */
export function block(c: Pen, text: string, weight: number, largest: number, smallest: number, most: number, tallest: number): Block {
  for (let size = largest; ; size -= 2) {
    c.font = `${weight} ${size}px ${FONT}`;
    let lines = wrap(c, text, most);
    const step = size * 1.22;
    if (size <= smallest || (lines.length * step <= tallest && lines.length <= (size > 60 ? 4 : 7))) { lines = even(c, text, lines, most); return { lines, size, step, width: Math.max(0, ...lines.map((l) => c.measureText(l).width)), height: lines.length * step }; }
  }
}
export function write(c: Pen, b: Block, x: number, top: number, weight: number, ink: string, align: CanvasTextAlign = "center") {
  c.font = `${weight} ${b.size}px ${FONT}`;
  c.fillStyle = ink;
  c.textAlign = align;
  c.textBaseline = "middle";
  b.lines.forEach((l, i) => c.fillText(l, x, top + b.step * (i + 0.5)));
}
const panel = (c: Pen, x: number, y: number, w: number, h: number, r: number) => { c.beginPath(); c.roundRect(x, y, w, h, r); c.fill(); };

/** Names and buttons of the networks cover the edges of an upright video. */
type Lettering = Pick<VideoPlan, "frame" | "look" | "place" | "colour">;
const room = (plan: Pick<VideoPlan, "frame">, w: number, h: number) => (plan.frame === "story" ? { left: w * 0.08, right: w * 0.13, top: h * 0.15, bottom: h * 0.22 } : { left: w * 0.08, right: w * 0.08, top: h * 0.09, bottom: h * 0.09 });

/** `largest` and `smallest`: the size of the letters. A cover is seen very small, so its words are larger. */
function words(c: Pen, plan: Lettering, s: Pick<Scene, "text">, w: number, h: number, on: number, [largest, smallest, share] = [84, 40, 0.34]) {
  if (!s.text.trim()) return;
  const r = room(plan, w, h);
  const wide = w - r.left - r.right;
  const unit = Math.min(w, h) / 1080;
  const pad = 34 * unit;
  const b = block(c, s.text, 700, largest! * unit, smallest! * unit, wide - 2 * pad, h * share!);
  const tall = b.height + 2 * pad;
  const top = plan.place === "top" ? r.top : plan.place === "middle" ? (h - tall) / 2 : h - r.bottom - tall;
  const x = r.left + wide / 2;
  c.save();
  c.globalAlpha *= on;
  c.translate(0, (1 - on) * 36 * unit);
  if (plan.look === "clear") {
    c.shadowColor = "rgb(0 0 0 / 65%)";
    c.shadowBlur = 26 * unit;
    c.shadowOffsetY = 3 * unit;
    write(c, b, x, top + pad, 700, "#ffffff");
  } else {
    c.fillStyle = plan.colour;
    if (plan.look === "band") c.fillRect(0, top, w, tall);
    else panel(c, x - b.width / 2 - pad, top, b.width + 2 * pad, tall, 26 * unit);
    write(c, b, x, top + pad, 700, inkOn(plan.colour));
  }
  c.restore();
}

/** Behind white words the picture gets a little darker, so that they can be read on snow too. */
export function shade(c: Pen, plan: Pick<VideoPlan, "place">, w: number, h: number) {
  const g = c.createLinearGradient(0, 0, 0, h);
  const dark = (at: number, much: number) => g.addColorStop(at, `rgb(0 0 0 / ${much}%)`);
  if (plan.place === "top") { dark(0, 62); dark(0.55, 0); dark(1, 0); }
  else if (plan.place === "middle") { dark(0, 0); dark(0.5, 48); dark(1, 0); }
  else { dark(0, 0); dark(0.4, 0); dark(0.75, 60); dark(1, 60); }
  c.fillStyle = g;
  c.fillRect(0, 0, w, h);
}

/** The last card: the logo, what people should do, and where. */
function end(c: Pen, plan: VideoPlan, s: Scene, logo: Ready | undefined, w: number, h: number, on: number) {
  const r = room(plan, w, h);
  const wide = w - r.left - r.right;
  const unit = Math.min(w, h) / 1080;
  const x = r.left + wide / 2;
  const ink = inkOn(plan.colour);
  const big = s.text.trim() ? block(c, s.text, 700, 100 * unit, 46 * unit, wide, h * 0.32) : null;
  const small = s.small.trim() ? block(c, s.small, 500, 48 * unit, 30 * unit, wide, h * 0.12) : null;
  const gap = 44 * unit;
  const side = logo ? Math.min(wide * 0.6, h * 0.24) : 0;
  const scale = logo ? Math.min(side / logo.image.width, side / logo.image.height) : 0;
  const parts = [logo ? logo.image.height * scale : 0, big?.height ?? 0, small?.height ?? 0].filter((n) => n > 0);
  let y = (h - parts.reduce((a, b) => a + b, 0) - gap * Math.max(0, parts.length - 1)) / 2;
  c.save();
  c.globalAlpha *= on;
  c.translate(0, (1 - on) * 36 * unit);
  if (logo) {
    const lw = logo.image.width * scale, lh = logo.image.height * scale;
    c.save();
    c.beginPath();
    c.roundRect(x - lw / 2, y, lw, lh, 20 * unit);
    c.clip();
    drawAt(c, logo.image, w, h, scale, x, y + lh / 2);
    c.restore();
    y += lh + gap;
  }
  if (big) { write(c, big, x, y, 700, ink); y += big.height + gap; }
  if (small) write(c, small, x, y, 500, ink);
  c.restore();
}

/** The small note that a computer speaks. */
function notice(c: Pen, plan: VideoPlan, w: number, h: number) {
  const r = room(plan, w, h);
  const unit = Math.min(w, h) / 1080;
  c.font = `600 ${32 * unit}px ${FONT}`;
  const text = plan.notice.trim();
  const wide = c.measureText(text).width + 32 * unit;
  const y = plan.place === "top" ? h - r.bottom : r.top - 60 * unit;
  c.fillStyle = "rgb(0 0 0 / 55%)";
  panel(c, r.left, y, wide, 48 * unit, 24 * unit);
  c.fillStyle = "#ffffff";
  c.textAlign = "left";
  c.textBaseline = "middle";
  c.fillText(text, r.left + 16 * unit, y + 25 * unit);
}

function scene(c: Pen, plan: VideoPlan, t: Timed, index: number, at: number, w: number, h: number, pictures: Pictures) {
  // Its words are gone before those of the next scene come.
  const leaving = 1 - smooth((at - t.length) / (MELT * 0.6));
  const s = t.scene;
  const p = s.picture === null ? undefined : pictures.get(s.clip ? s.id : s.picture);
  const far = Math.min(1, Math.max(0, at / (t.length + MELT)));
  // The first card shows its words at once: many networks take the first moment as the cover.
  const on = (index === 0 ? 1 : smooth((at - MELT * 0.6) / 0.4)) * leaving;
  c.imageSmoothingEnabled = true;
  c.imageSmoothingQuality = "high";
  if (s.kind === "end" || !p) {
    ground(c, w, h, plan.colour);
    if (s.kind === "end") return end(c, plan, s, p, w, h, on);
    // Without a picture, the words stand alone in the middle.
    return end(c, plan, { ...s, small: "" }, undefined, w, h, on);
  }
  // Closer in one scene, further away in the next. A film moves by itself.
  const zoom = s.clip ? 1 : 1 + 0.085 * (index % 2 ? 1 - far : far);
  const cover = Math.max(w / p.image.width, h / p.image.height);
  if (fills(p, w, h, s.fit)) drawAt(c, p.image, w, h, cover * zoom);
  else {
    drawAt(c, p.soft, w, h, Math.max(w / p.soft.width, h / p.soft.height) * 1.1);
    c.fillStyle = "rgb(0 0 0 / 22%)";
    c.fillRect(0, 0, w, h);
    drawAt(c, p.image, w, h, Math.min(w / p.image.width, h / p.image.height) * (0.94 + (zoom - 1) * 0.7));
  }
  if (plan.look === "clear" && s.text.trim()) shade(c, plan, w, h);
  words(c, plan, s, w, h, on);
}

/** Draws the moment `at`, in seconds. The canvas can have any size of the same shape. */
export function drawMoment(c: Pen, plan: VideoPlan, scenes: Timed[], at: number, pictures: Pictures): void {
  const { width, height } = c.canvas;
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.globalAlpha = 1;
  if (!scenes.length) {
    ground(c, width, height, plan.colour);
    return;
  }
  const found = scenes.findIndex((t) => at < t.start + t.length);
  const i = found < 0 ? scenes.length - 1 : found;
  const now = scenes[i]!, before = scenes[i - 1];
  const inside = at - now.start;
  if (before && inside < MELT) {
    scene(c, plan, before, i - 1, before.length + inside, width, height, pictures);
    c.save();
    c.globalAlpha = smooth(inside / MELT);
    scene(c, plan, now, i, inside, width, height, pictures);
    c.restore();
  } else scene(c, plan, now, i, inside, width, height, pictures);
  if (plan.voice && !plan.own && plan.notice.trim() && scenes.some((t) => t.scene.say.trim())) notice(c, plan, width, height);
}

/** One picture in a new shape. `focus`, from 0 to 1, says which part stays when something is cut off. */
export function drawInto(c: Pen, p: Ready, fit: Fit, focus = 0.5): void {
  const { width: w, height: h } = c.canvas;
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.imageSmoothingEnabled = true;
  c.imageSmoothingQuality = "high";
  if (fills(p, w, h, fit)) {
    const scale = Math.max(w / p.image.width, h / p.image.height);
    const [over, under] = [p.image.width * scale - w, p.image.height * scale - h];
    return drawAt(c, p.image, w, h, scale, w / 2 + over * (0.5 - focus), h / 2 + under * (0.5 - focus));
  }
  drawAt(c, p.soft, w, h, Math.max(w / p.soft.width, h / p.soft.height) * 1.1);
  c.fillStyle = "rgb(0 0 0 / 22%)";
  c.fillRect(0, 0, w, h);
  drawAt(c, p.image, w, h, Math.min(w / p.image.width, h / p.image.height));
}

export interface CoverLook extends Pick<VideoPlan, "look" | "place" | "colour"> { text: string; fit: Fit; focus: number }
/** A cover: one picture, and a few large words on it. */
export function drawCover(c: Pen, p: Ready, how: CoverLook): void {
  const { width: w, height: h } = c.canvas;
  drawInto(c, p, how.fit, how.focus);
  if (!how.text.trim()) return;
  if (how.look === "clear") shade(c, how, w, h);
  words(c, { ...how, frame: h > w * 1.6 ? "story" : "wide" }, how, w, h, 1, w > h ? [170, 70, 0.62] : [140, 60, 0.4]);
}

export const LINE_LOOKS = { edge: "White with a dark edge", panel: "On a field in your colour" } as const;
export type LineLook = keyof typeof LINE_LOOKS;
export interface LineStyle { look: LineLook; place: VideoPlan["place"]; colour: string }
/** What somebody says, as words in the picture. */
export function drawLine(c: Pen, text: string, how: LineStyle): void {
  if (!text.trim()) return;
  const { width: w, height: h } = c.canvas, upright = h > w * 1.4;
  const r = room({ frame: upright ? "story" : "wide" }, w, h), wide = w - 2 * Math.max(r.left, r.right), unit = Math.min(w, h) / 1080;
  c.save();
  c.setTransform(1, 0, 0, 1, 0, 0);
  const b = block(c, text, 700, (upright ? 62 : 54) * unit, 34 * unit, wide - 48 * unit, h * 0.2);
  const top = how.place === "top" ? r.top : how.place === "middle" ? (h - b.height) / 2 : h - r.bottom - b.height, x = w / 2;
  if (how.look === "panel") {
    c.fillStyle = how.colour;
    panel(c, x - b.width / 2 - 24 * unit, top - 14 * unit, b.width + 48 * unit, b.height + 28 * unit, 16 * unit);
    write(c, b, x, top, 700, inkOn(how.colour));
  } else {
    c.font = `700 ${b.size}px ${FONT}`;
    c.textAlign = "center";
    c.textBaseline = "middle";
    c.lineJoin = "round";
    c.lineWidth = b.size * 0.22;
    c.strokeStyle = "rgb(0 0 0 / 82%)";
    b.lines.forEach((l, i) => c.strokeText(l, x, top + b.step * (i + 0.5)));
    write(c, b, x, top, 700, "#ffffff");
  }
  c.restore();
}

export const sizeOf = (plan: VideoPlan) => frame(plan.frame);
