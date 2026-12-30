/** A picture series: one text on several slides, which the browser draws. The server, the preview and the finished pictures agree on this. */
import type { Shape } from "./pictures.ts";

export const FEWEST_SLIDES = 2;
export const MOST_SLIDES = 8;
/** What the app suggests: enough to tell something, and few enough to be read to the end. */
export const USUAL_SLIDES = 6;
export const TITLE_MOST = 90;
export const TEXT_MOST = 240;

export interface Slide { id: string; title: string; text: string; /** One of the pictures of the business. */ picture: number | null }
export const SLIDE_LOOKS = { colour: "In your colour", light: "Light", dark: "Dark" } as const;
export type SlideLook = keyof typeof SLIDE_LOOKS;
export const SLIDE_LOOK_IDS = Object.keys(SLIDE_LOOKS) as [SlideLook, ...SlideLook[]];
export interface Series {
  slides: Slide[];
  look: SlideLook;
  /** Such as #0a6e55. */
  colour: string;
  /** Stands small on every slide. */
  name: string;
  /** A picture for the last slide. */
  logo: number | null;
  /** null: the shapes that suit the channels of the post. */
  shape: Shape | null;
}

const LIST = /^\s*(?:[-–•*]|\d{1,2}[.)])\s+/;
const ONLY_TAGS = /^(?:\s*#[\p{L}\p{N}_]+)+\s*$/u;
/** Headings, bold words and links of an article look odd on a picture. */
const bare = (line: string) => line.replace(/^\s*#{1,6}\s+/, "").replace(/\*\*|__|`/g, "").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").trim();
const sentences = (text: string) => [...new Intl.Segmenter(undefined, { granularity: "sentence" }).segment(text)].map((s) => s.segment.trim()).filter(Boolean);

/** At most so many characters, and never half a word. */
export function cut(text: string, most: number): string {
  const t = text.replace(/\s+/g, " ").trim();
  if (t.length <= most) return t;
  const part = t.slice(0, most - 1), space = part.lastIndexOf(" ");
  return `${(space > most / 2 ? part.slice(0, space) : part).replace(/[\s,;:.–-]+$/, "")}…`;
}

/** The post on slides, without an AI: the opening, then the points, then the last sentence. Nothing is added. */
export function slidesFrom(title: string, text: string, most = USUAL_SLIDES): Omit<Slide, "id">[] {
  const lines = text.split("\n").filter((l) => l.trim() && !ONLY_TAGS.test(l));
  const points = lines.filter((l) => LIST.test(l)).map((l) => bare(l.replace(LIST, "")));
  const listed = points.length >= 2;
  const said = lines.filter((l) => !(listed && LIST.test(l))).flatMap((l) => sentences(bare(l))).map((s) => s.replace(/(?:\s*#[\p{L}\p{N}_]+)+\s*$/u, "").trim()).filter(Boolean);
  const first = bare(title) || said.shift() || points.shift() || "";
  if (!first) return [];
  const room = Math.max(0, most - 2);
  const last = said.length > (listed ? 0 : 1) ? said.pop()! : "";
  const all = listed ? points : said;
  const groups: string[][] = [];
  const count = Math.min(room, all.length);
  // As even as possible, in the order of the text.
  for (let i = 0; i < count; i++) groups.push(all.slice(Math.round((i * all.length) / count), Math.round(((i + 1) * all.length) / count)));
  const slide = (parts: string[]): Omit<Slide, "id"> => {
    const [head = "", ...rest] = parts;
    return head.length <= 60 ? { title: head, text: cut(rest.join(" "), TEXT_MOST), picture: null } : { title: "", text: cut(parts.join(" "), TEXT_MOST), picture: null };
  };
  return [{ title: cut(first, TITLE_MOST), text: listed && said.length ? cut(said.join(" "), TEXT_MOST) : "", picture: null }, ...groups.map(slide), ...(last ? [{ title: cut(last, TITLE_MOST), text: "", picture: null }] : [])];
}

/** For people who cannot see the picture: exactly the words that stand on it. */
export const slideSays = (s: Pick<Slide, "title" | "text">, n: number, of: number): string => `Slide ${n} of ${of}. ${[s.title, s.text].map((t) => t.trim()).filter(Boolean).map((t) => (/[.!?…]$/.test(t) ? t : `${t}.`)).join(" ")}`.trim();
