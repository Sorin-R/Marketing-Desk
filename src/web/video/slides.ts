/** Draws one slide of a picture series. The preview and the finished picture both come from here, so they cannot differ. */
import type { Shape } from "../../shared/pictures.ts";
import type { Series } from "../../shared/slides.ts";
import { inkOn } from "../../shared/videos.ts";
import { block, drawAt, FONT, ground, type Pen, type Ready, write } from "./draw.ts";

export const SLIDE_SIZES: Record<Shape, [number, number]> = { wide: [1280, 720], story: [1080, 1920], square: [1080, 1080], portrait: [1080, 1350], tall: [1000, 1500] };
const RIGHT_TO_LEFT = /[\p{Script=Hebrew}\p{Script=Arabic}\p{Script=Syriac}\p{Script=Thaana}]/u;

/** The canvas can have any size of the same shape: everything is measured in the size of the finished picture. */
export function drawSlide(c: Pen, series: Omit<Series, "shape">, index: number, shape: Shape, pictures: Map<number, Ready>): void {
  const s = series.slides[index]!, of = series.slides.length;
  const [w, h] = SLIDE_SIZES[shape];
  const unit = Math.min(w, h) / 1080;
  const first = index === 0, last = index === of - 1 && of > 1;
  const p = s.picture === null ? undefined : pictures.get(s.picture);
  const logo = last && series.logo !== null ? pictures.get(series.logo) : undefined;
  c.setTransform(c.canvas.width / w, 0, 0, c.canvas.height / h, 0, 0);
  c.globalAlpha = 1;
  c.imageSmoothingEnabled = true;
  c.imageSmoothingQuality = "high";

  // The ground, and what is written on it.
  let ink: string = "#ffffff", accent = series.colour;
  if (series.look === "colour") { ground(c, w, h, series.colour); ink = accent = inkOn(series.colour); }
  else { c.fillStyle = series.look === "light" ? "#fbfaf7" : "#12171a"; c.fillRect(0, 0, w, h); ink = series.look === "light" ? "#15191b" : "#ffffff"; }

  // Names and buttons of the apps cover the edges of a full phone screen.
  const edge = shape === "story" ? { x: w * 0.09, top: h * 0.14, bottom: h * 0.2 } : { x: 84 * unit, top: 84 * unit, bottom: 84 * unit };
  const foot = 40 * unit;
  let box = { x: edge.x, y: edge.top, w: w - 2 * edge.x, h: h - edge.top - edge.bottom - foot - 36 * unit };
  const whole = p && first;
  const show = (x: number, y: number, bw: number, bh: number) => {
    c.save();
    c.beginPath();
    c.rect(x, y, bw, bh);
    c.clip();
    drawAt(c, p!.image, w, h, Math.max(bw / p!.image.width, bh / p!.image.height), x + bw / 2, y + bh / 2);
    c.restore();
  };
  if (whole) {
    show(0, 0, w, h);
    ink = accent = "#ffffff";
  } else if (p) {
    if (shape === "wide") { show(w * 0.58, 0, w * 0.42, h); box = { ...box, w: w * 0.58 - edge.x - 56 * unit }; }
    else { const tall = h * (shape === "story" ? 0.46 : 0.44); show(0, 0, w, tall); box = { ...box, y: tall + 60 * unit, h: h - edge.bottom - foot - 30 * unit - tall - 60 * unit }; }
  }

  // The words: as large as they can be, from the side where the language begins.
  const title = s.title.trim(), text = s.text.trim();
  const back = RIGHT_TO_LEFT.test((title + text).slice(0, 40));
  const align = back ? "right" as const : "left" as const, x = back ? box.x + box.w : box.x;
  const lw = logo ? Math.min(box.w * 0.5, h * 0.2, (h * 0.2 * logo.image.width) / logo.image.height) : 0, lh = logo ? (lw * logo.image.height) / logo.image.width : 0;
  const bar = 12 * unit, gap = 34 * unit;
  const used = bar + gap * 1.3 + (logo ? lh + gap * 1.4 : 0);
  const room = box.h - used - (title && text ? gap : 0);
  const big = title ? block(c, title, 700, (first ? 128 : 96) * unit, 44 * unit, box.w, text ? room * 0.55 : room) : null;
  const small = text ? block(c, text, title ? 400 : 600, (title ? 56 : 76) * unit, 32 * unit, box.w, room - (big?.height ?? 0)) : null;
  const tall = used + (big?.height ?? 0) + (small?.height ?? 0) + (big && small ? gap : 0);
  let y = whole ? box.y + box.h - tall : box.y + Math.max(0, (box.h - tall) / 2);
  if (whole) {
    // Dark from just above the first word, so that white words can be read on a bright photo too.
    const from = Math.max(0, y - h * 0.16), g = c.createLinearGradient(0, from, 0, h);
    const words = Math.min(0.9, Math.max(0.05, (y - from) / (h - from)));
    g.addColorStop(0, "rgb(0 0 0 / 0%)"); g.addColorStop(words, "rgb(0 0 0 / 58%)"); g.addColorStop(1, "rgb(0 0 0 / 74%)");
    c.fillStyle = g;
    c.fillRect(0, from, w, h - from);
  }
  if (logo) {
    c.save();
    c.beginPath();
    c.roundRect(back ? x - lw : x, y, lw, lh, 20 * unit);
    c.clip();
    drawAt(c, logo.image, w, h, lw / logo.image.width, (back ? x - lw : x) + lw / 2, y + lh / 2);
    c.restore();
    y += lh + gap * 1.4;
  }
  c.fillStyle = accent;
  c.beginPath();
  c.roundRect(back ? x - 96 * unit : x, y, 96 * unit, bar, bar / 2);
  c.fill();
  y += bar + gap * 1.3;
  if (big) { write(c, big, x, y, 700, ink, align); y += big.height + gap; }
  if (small) write(c, small, x, y, title ? 400 : 600, ink, align);

  // Whose it is, how far one is, and that there is more.
  const line = h - edge.bottom - foot / 2, side = shape === "wide" && p && !whole ? w * 0.58 - 56 * unit : w - edge.x;
  c.save();
  c.globalAlpha = 0.78;
  c.fillStyle = c.strokeStyle = ink;
  c.textBaseline = "middle";
  c.font = `600 ${30 * unit}px ${FONT}`;
  c.textAlign = "right";
  const place = `${index + 1}/${of}`, wide = c.measureText(place).width;
  if (last) c.fillText(place, side, line);
  else {
    const end = side, begin = end - 56 * unit, head = 13 * unit;
    c.lineWidth = 4 * unit;
    c.lineCap = c.lineJoin = "round";
    c.beginPath();
    c.moveTo(begin, line); c.lineTo(end, line);
    c.moveTo(end - head, line - head); c.lineTo(end, line); c.lineTo(end - head, line + head);
    c.stroke();
    c.fillText(place, begin - 18 * unit, line);
  }
  c.textAlign = "left";
  let name = series.name.trim();
  const most = side - edge.x - wide - 120 * unit;
  while (name.length > 1 && c.measureText(name).width > most) name = `${name.replace(/…$/, "").slice(0, -1).trimEnd()}…`;
  c.fillText(name, edge.x, line);
  c.restore();
}
