/** How the app looks in this browser: light or dark, its colour, the background and glass. Nothing of it is sent to the server. */
import { WALLS, type WallId, wallImage } from "./walls.ts";

export const MODES = ["dark", "light", "auto"] as const;
export type Mode = (typeof MODES)[number];
export type Shade = "light" | "dark";
export interface Look {
  mode: Mode;
  /** For buttons, links and charts. */
  colour: string;
  wall: WallId | "photo";
  /** The panels let the background shine through. */
  glass: boolean;
  tint: string;
  /** How much shines through, in percent. */
  clear: number;
}
/** More than this, and text would be hard to read on some photos. */
export const CLEAREST = 40;
export const START: Look = { mode: "auto", colour: "#0d6b54", wall: "orbit", glass: true, tint: "#16233f", clear: 24 };

export const COLOURS = [["#0d6b54", "Evergreen"], ["#1f5fd0", "Cobalt"], ["#0b7285", "Petrol"], ["#7a3b8f", "Plum"], ["#b42358", "Berry"], ["#b4451f", "Brick"], ["#946200", "Ochre"], ["#3d444d", "Graphite"]] as const;
export const TINTS = [["#16233f", "Night blue"], ["#2563eb", "Blue"], ["#0f8a5f", "Green"], ["#6d4bd8", "Purple"], ["#d6408a", "Pink"], ["#e0691f", "Orange"], ["#6b7280", "Grey"]] as const;

const PLACE = "look";
const isHex = (s: unknown): s is string => typeof s === "string" && /^#[0-9a-f]{6}$/i.test(s);
/** Whatever is saved, the result is always a look that works. */
export function readLook(text: string | null): Look {
  let saved: Partial<Record<keyof Look, unknown>> = {};
  try { saved = (JSON.parse(text ?? "null") as typeof saved | null) ?? {}; } catch { /* the start look */ }
  const { mode, colour, wall, glass, tint, clear } = saved;
  return {
    mode: MODES.find((m) => m === mode) ?? START.mode,
    colour: isHex(colour) ? colour.toLowerCase() : START.colour,
    wall: wall === "photo" ? "photo" : (WALLS.find((w) => w.id === wall)?.id ?? START.wall),
    glass: typeof glass === "boolean" ? glass : START.glass,
    tint: isHex(tint) ? tint.toLowerCase() : START.tint,
    clear: typeof clear === "number" && Number.isFinite(clear) ? Math.min(CLEAREST, Math.max(0, Math.round(clear))) : START.clear,
  };
}
export const savedLook = (): Look => { try { return readLook(localStorage.getItem(PLACE)); } catch { return START; } };

/* Colours. OKLCH describes them the way people see them, so "a little darker" is the same step for every hue. */
type Three = [number, number, number];
const channels = (hex: string): Three => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as Three;
const hexOf = (c: Three) => `#${c.map((x) => Math.round(Math.min(1, Math.max(0, x)) * 255).toString(16).padStart(2, "0")).join("")}`;
const toLinear = (x: number) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4);
const toGamma = (x: number) => (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055);
const luminance = (hex: string) => { const [r, g, b] = channels(hex).map(toLinear) as Three; return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
/** From 1 to 21. Text needs 4.5. */
export const contrast = (a: string, b: string) => { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p) as [number, number]; return (x + 0.05) / (y + 0.05); };

function toLab(hex: string): Three {
  const [r, g, b] = channels(hex).map(toLinear) as Three;
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b), m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b), s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}
function labToLinear([L, a, b]: Three): Three {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3, m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3, s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
}
export const toLch = (hex: string) => { const [l, a, b] = toLab(hex); return { l, c: Math.hypot(a, b), h: ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360 }; };
/** The nearest colour that a screen can show: with less colour, never with another hue. */
export function fromLch(l: number, c: number, h: number): string {
  for (let k = c; ; k -= 0.004) {
    const rgb = labToLinear([l, Math.max(0, k) * Math.cos((h * Math.PI) / 180), Math.max(0, k) * Math.sin((h * Math.PI) / 180)]);
    if (k <= 0 || rgb.every((x) => x > -0.0005 && x < 1.0005)) return hexOf(rgb.map((x) => toGamma(Math.min(1, Math.max(0, x)))) as Three);
  }
}
const mix = (a: string, part: number, b: string) => { const x = toLab(a), y = toLab(b); return hexOf(labToLinear(x.map((v, i) => v * part + y[i]! * (1 - part)) as Three).map((v) => toGamma(Math.max(0, v))) as Three); };
/** What the eye sees when a half-clear colour lies on another one. */
const over = (top: string, part: number, below: string) => { const x = channels(top), y = channels(below); return hexOf(x.map((v, i) => v * part + y[i]! * (1 - part)) as Three); };

const PAPER: Record<Shade, string> = { light: "#ffffff", dark: "#1e2321" };
/** How much of its own shade is laid over a photo that shines through glass. Nobody knows how bright a photo is. */
export const VEIL = 0.45;
function paneOf(look: Look, shade: Shade): string {
  if (shade === "light") return mix(look.tint, 0.09, "#fcfdfd");
  // Dark glass stays dark, also in yellow or white.
  const { l, c, h } = toLch(look.tint);
  return mix(fromLch(Math.min(l, 0.55), c, h), 0.26, "#14181a");
}

/** The light in a background that takes the chosen colour. */
export function glowOf(look: Look, shade: Shade): string {
  const { c, h } = toLch(look.colour);
  return shade === "light" ? fromLch(0.88, Math.min(c, 0.075), h) : fromLch(0.4, Math.min(c, 0.1), h);
}

/** The backgrounds on which text can stand, with the worst place of the picture behind them. */
export function papers(look: Look, shade: Shade): string[] {
  if (!look.glass) return [PAPER[shade]];
  const pane = paneOf(look, shade), part = 1 - look.clear / 100;
  const own = WALLS.find((w) => w.id === look.wall);
  const behind = own ? [...own[shade].range, ...(own.tinted ? [glowOf(look, shade)] : [])] : (["#000000", "#ffffff"] as const).map((c) => over(shade === "light" ? "#ffffff" : "#000000", VEIL, c));
  return behind.flatMap((b) => { const sheet = over(pane, part, b); return [sheet, over("#ffffff", shade === "light" ? 0.55 : 0.055, sheet)]; });
}

/** The same hue, darker or lighter until it can be read on every paper. */
function readable(hex: string, on: string[], shade: Shade, wanted = 4.6): string {
  const { l, c, h } = toLch(hex);
  let best = hex;
  for (let step = 0; step <= 60; step++) {
    const next = shade === "light" ? l - step * 0.01 : l + step * 0.01;
    if (next < 0 || next > 1) break;
    best = step ? fromLch(next, c, h) : hex;
    if (on.every((p) => contrast(best, p) >= wanted)) break;
  }
  return best;
}

const FIXED: Record<Shade, Record<"muted" | "good" | "warn" | "bad" | "info", string>> = {
  light: { muted: "#59635f", good: "#17693a", warn: "#7a4b00", bad: "#b0261d", info: "#1f558c" },
  dark: { muted: "#a3aeaa", good: "#7fd29b", warn: "#f0c069", bad: "#ff9b91", info: "#93c1ee" },
};
/** Below this, a colour is a grey. */
const GREY = 0.03;

export function colours(look: Look, shade: Shade) {
  const on = papers(look, shade);
  const { l, c, h } = toLch(look.colour);
  const grey = c < GREY;
  // On a tinted row the contrast is a little lower, so links and buttons start with more.
  const accent = readable(fromLch(shade === "light" ? Math.min(l, 0.52) : grey ? 0.9 : Math.max(l, 0.78), shade === "light" ? c : Math.min(c, 0.13), h), on, shade, 5.4);
  const fixed = FIXED[shade];
  return {
    accent, accentText: shade === "light" ? "#ffffff" : fromLch(0.2, Math.min(c, 0.04), h),
    // Next to it in the light of the assistant. Only for decoration, never for words.
    second: fromLch(shade === "light" ? 0.62 : 0.8, grey ? 0.02 : Math.max(0.09, Math.min(c, 0.13)), (h + 48) % 360),
    muted: readable(fixed.muted, on, shade), good: readable(fixed.good, on, shade), warn: readable(fixed.warn, on, shade), bad: readable(fixed.bad, on, shade), info: readable(fixed.info, on, shade),
    pane: paneOf(look, shade),
    // A grey line looks like something that does not matter, so a grey look gets blue charts.
    chart: readable(grey ? (shade === "light" ? "#257de0" : "#338ced") : fromLch(shade === "light" ? 0.56 : 0.66, Math.max(0.11, Math.min(c, 0.17)), h), on, shade, 3),
  };
}

const mediaDark = () => matchMedia("(prefers-color-scheme: dark)");
export const shadeOf = (look: Look): Shade => (look.mode === "auto" ? (mediaDark().matches ? "dark" : "light") : look.mode);

/** Puts a look on the whole page, or on the small picture of it in the settings. */
export function wear(look: Look, photo: string | null, on: HTMLElement): void {
  const shade = shadeOf(look);
  const light = colours(look, "light"), dark = colours(look, "dark");
  const { c, h } = toLch(look.colour);
  const wall = look.wall === "photo" ? (photo ? `url("${photo}")` : "none") : wallImage(look.wall, shade, glowOf(look, shade));
  const s = on.style;
  s.colorScheme = look.mode === "auto" ? "light dark" : look.mode;
  s.setProperty("--hue", h.toFixed(1));
  s.setProperty("--tone", c < GREY ? "0" : "1");
  for (const key of ["accent", "second", "accentText", "muted", "good", "warn", "bad", "info", "pane", "chart"] as const) s.setProperty(`--${key === "accentText" ? "accent-text" : key}`, `light-dark(${light[key]}, ${dark[key]})`);
  s.setProperty("--clear", `${look.clear}%`);
  s.setProperty("--wall", wall);
  on.dataset.wall = look.wall;
  on.dataset.shade = shade;
  on.dataset.panels = look.glass ? "glass" : "solid";
}

/* The photo is too large for the small memory of the settings, so it has a place of its own. */
const store = <T>(mode: IDBTransactionMode, work: (s: IDBObjectStore) => IDBRequest<T>) => new Promise<T>((done, fail) => {
  const open = indexedDB.open("look", 1);
  open.onupgradeneeded = () => void open.result.createObjectStore("photo");
  open.onerror = () => fail(open.error);
  open.onsuccess = () => {
    const db = open.result, move = db.transaction("photo", mode), ask = work(move.objectStore("photo"));
    move.oncomplete = () => { db.close(); done(ask.result); };
    move.onerror = move.onabort = () => { db.close(); fail(move.error); };
  };
});
export const savedPhoto = () => store<Blob | undefined>("readonly", (s) => s.get("wall")).catch(() => undefined);
const keepPhoto = (photo: Blob | null) => (photo ? store("readwrite", (s) => s.put(photo, "wall")) : store("readwrite", (s) => s.delete("wall")));

let shown: string | null = null;
const page = () => document.documentElement;
function show(look: Look, photo: Blob | undefined | null): void {
  const old = shown;
  shown = photo ? URL.createObjectURL(photo) : null;
  wear(look, shown, page());
  if (old) URL.revokeObjectURL(old);
}

/** Before the first picture of the page is drawn. A photo follows a moment later. */
export function startLook(): void {
  const again = () => { const look = savedLook(); if (look.wall === "photo") void savedPhoto().then((p) => show(look, p)); else show(look, null); };
  wear(savedLook(), null, page());
  if (savedLook().wall === "photo") again();
  mediaDark().addEventListener("change", again);
  // Another tab of the app has changed it.
  addEventListener("storage", (e) => { if (e.key === PLACE || e.key === null) again(); });
}

/** photo: undefined leaves the saved one as it is. */
export async function saveLook(look: Look, photo?: Blob | null): Promise<void> {
  if (photo !== undefined) await keepPhoto(photo);
  localStorage.setItem(PLACE, JSON.stringify(look));
  show(look, look.wall === "photo" ? (photo ?? (await savedPhoto())) : null);
}

export const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"];
export const PHOTO_LIMIT = 10_000_000;
const LONGEST = 2560;
/** Makes a photo as large as a screen needs it. That also leaves out where and when it was taken. */
export async function preparePhoto(file: File): Promise<Blob> {
  if (!PHOTO_TYPES.includes(file.type)) throw new Error("Please choose a photo in the format JPG, PNG or WebP.");
  if (file.size > PHOTO_LIMIT) throw new Error("This photo is larger than 10 MB. Please choose a smaller one.");
  const image = await createImageBitmap(file, { imageOrientation: "from-image" }).catch(() => { throw new Error("This photo cannot be opened. Please choose another one."); });
  const part = Math.min(1, LONGEST / Math.max(image.width, image.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(image.width * part));
  canvas.height = Math.max(1, Math.round(image.height * part));
  canvas.getContext("2d")!.drawImage(image, 0, 0, canvas.width, canvas.height);
  image.close();
  return new Promise((done, fail) => canvas.toBlob((b) => (b ? done(b) : fail(new Error("This photo cannot be used. Please choose another one."))), "image/jpeg", 0.88));
}
