/** Shapes and looks of pictures, shared by the server and the web interface. */

export type Shape = "square" | "portrait" | "tall" | "story" | "wide";

/** Every edge is a multiple of 16, because OpenAI accepts nothing else. */
export const SHAPES: { id: Shape; name: string; ratio: string; width: number; height: number }[] = [
  { id: "square", name: "Square", ratio: "1:1", width: 1024, height: 1024 },
  { id: "portrait", name: "Portrait", ratio: "4:5", width: 1024, height: 1280 },
  { id: "tall", name: "Tall", ratio: "2:3", width: 1024, height: 1536 },
  { id: "story", name: "Full phone screen", ratio: "9:16", width: 1008, height: 1792 },
  { id: "wide", name: "Wide", ratio: "16:9", width: 1792, height: 1008 },
];
export const SHAPE_IDS = SHAPES.map((s) => s.id) as [Shape, ...Shape[]];
export const shape = (id: Shape) => SHAPES.find((s) => s.id === id)!;

export type Look = "auto" | "photo" | "illustration" | "poster" | "minimal" | "3d";
export const LOOKS: { id: Look; name: string }[] = [
  { id: "auto", name: "Let the AI choose" },
  { id: "photo", name: "Photo" },
  { id: "illustration", name: "Drawing" },
  { id: "poster", name: "Bold poster" },
  { id: "minimal", name: "Simple and calm" },
  { id: "3d", name: "3D" },
];
export const LOOK_IDS = LOOKS.map((l) => l.id) as [Look, ...Look[]];

/** What the AI is told when it describes a picture for people who cannot see it. The words go to the networks with the picture. */
export const SHOWS = "For people who cannot see the picture: one or two plain sentences on what can be seen in it, as if it were finished, such as “A bowl of soup stands on a wooden table.” Never an instruction such as “Show a bowl”. Name only what is sure to be in it, and quote the words written in it. In the language of the post";

const ORDER = /^(?:please\s+)?(?:show|(?:create|make|draw|paint|generate|design|depict|illustrate)(?=\s+(?:me|us|an?|the|one|our|my)\s))\s+(?:(?:me|us)\s+)?(?:(?:an?|the|one)\s+(?:[\w-]+\s+){0,2}(?:picture|image|photo|photograph|illustration|drawing|poster)\s+(?:of|showing|that shows|with)\s+)?/i;
const WISH = /^(?:please|set|use|add|keep|avoid|make|let|give|include|put|leave|choose|do not|don[’']t|no)\s/i;
/** The description of a picture. Without one from the AI, it is the idea, freed from the usual English words of an order. */
export function describePicture(idea: string, words: string, shows = ""): string {
  const [first = "", ...rest] = idea.trim().split(/(?<=[.!?])\s+/);
  const plain = [first.replace(ORDER, "").replace(/^./u, (c) => c.toUpperCase()), ...rest.filter((s) => !WISH.test(s))].join(" ");
  const seen = (shows.trim() || plain || idea.trim()).slice(0, 600);
  return words.trim() && !seen.toLowerCase().includes(words.trim().toLowerCase()) ? `${seen} It says: ${words.trim()}` : seen;
}

export type Quality = "draft" | "good" | "finest";
export const QUALITY_IDS: [Quality, ...Quality[]] = ["draft", "good", "finest"];
export const QUALITY_NAME: Record<Quality, string> = { draft: "Draft", good: "Good", finest: "Finest" };

/** Shapes that look right on a network, best first. */
const WANTS: Record<string, Shape[]> = {};
const wants = (shapes: Shape[], ...networks: string[]) => networks.forEach((n) => (WANTS[n] = shapes));
wants(["portrait", "square"], "instagram", "instagram-personal", "pixelfed");
wants(["portrait", "square", "wide"], "facebook", "facebook-groups", "threads");
wants(["square", "portrait", "wide"], "linkedin", "linkedin-page");
wants(["portrait", "tall"], "xiaohongshu", "lemon8");
wants(["tall"], "pinterest");
wants(["story"], "tiktok", "douyin", "kuaishou", "snapchat", "whatsapp-channels", "wechat-channels", "kwai", "clapper", "josh", "sharechat");
wants(["wide", "square"], "x", "email", "email-services", "google-business", "youtube-community");
wants(["wide"], "wordpress", "ghost", "blogger", "webflow", "shopify-blog", "devto", "hashnode", "medium", "substack", "youtube", "wechat", "note", "ameba", "hatena", "qiita", "zenn", "naver-blog", "tistory", "brunch", "pixnet", "vocus", "habr", "vcru", "dzen", "livejournal", "qzone", "toutiao", "baijiahao");
// A story and a reel fill the phone, whatever a normal post on the same network looks like.
wants(["story"], "instagram-story", "facebook-story", "facebook-reel");
const ANY: Shape[] = ["square", "wide", "portrait"];
/** The same for videos. Where nothing stands here, every shape is fine. */
const FILMS: Record<string, Shape[]> = {
  youtube: ["wide", "story"], instagram: ["story"], "instagram-story": ["story"], "facebook-story": ["story"], "facebook-reel": ["story"], tiktok: ["story"], pinterest: ["tall", "story", "portrait", "square"],
};
/** What the settings of a post say about its shape. */
type Placed = { as?: unknown; shape?: unknown } | null | undefined;
/** The place inside a network, when a post has another shape there: "instagram-story", "facebook-reel". */
export const spotOf = (network: string, o: Placed): string => (o?.as === "story" || o?.as === "reel" ? `${network}-${o.as}` : network);
/** The network that such a place belongs to. */
export const networkOf = (spot: string): string => spot.replace(/-(?:story|reel)$/, "");
export const shapesFor = (network: string): Shape[] => WANTS[network] ?? ANY;

/** The fewest shapes that suit all these networks. With equal numbers, the ones the networks like most. */
export function suggestShapes(networks: string[]): Shape[] {
  if (!networks.length) return ["square"];
  let best: { shapes: Shape[]; score: number } | null = null;
  for (let mask = 1; mask < 1 << SHAPES.length; mask++) {
    const shapes = SHAPE_IDS.filter((_, i) => mask & (1 << i));
    const ranks = networks.map((n) => shapesFor(n).findIndex((s) => shapes.includes(s)));
    if (ranks.includes(-1)) continue;
    const score = shapes.length * 1000 + ranks.reduce((a, b) => a + b, 0);
    if (!best || score < best.score) best = { shapes, score };
  }
  // The shape that most networks use is made first. The others are made from it.
  const uses = (s: Shape) => networks.filter((n) => shapesFor(n).find((x) => best!.shapes.includes(x)) === s).length;
  return best!.shapes.sort((a, b) => uses(b) - uses(a));
}

/** What a network takes at all. A picture that breaks these rules is refused there, whatever its shape. */
export const FITS: Record<string, { types: string[]; size: number; ratio?: [number, number] }> = {
  facebook: { types: ["image/jpeg", "image/png", "image/gif"], size: 10_000_000 },
  // 4:5 to 1.91:1. The first number leaves room for rounding to whole pixels.
  instagram: { types: ["image/jpeg"], size: 8_000_000, ratio: [0.799, 1.911] },
  "instagram-story": { types: ["image/jpeg"], size: 8_000_000 },
  "facebook-story": { types: ["image/jpeg", "image/png"], size: 10_000_000 },
  threads: { types: ["image/jpeg", "image/png"], size: 8_000_000, ratio: [0.1, 10] },
  linkedin: { types: ["image/jpeg", "image/png", "image/gif"], size: 10_000_000 },
  "linkedin-page": { types: ["image/jpeg", "image/png", "image/gif"], size: 10_000_000 },
  pinterest: { types: ["image/jpeg", "image/png"], size: 10_000_000 },
  "google-business": { types: ["image/jpeg", "image/png"], size: 5_000_000 },
  x: { types: ["image/jpeg", "image/png", "image/webp", "image/gif"], size: 5_000_000 },
};

interface Sized {
  width: number | null;
  height: number | null;
  mime?: string;
  size?: number;
}

export function fits(network: string, p: Sized): boolean {
  const rule = FITS[network];
  if (!rule || p.mime?.startsWith("video/")) return true;
  const ratio = p.width && p.height ? p.width / p.height : null;
  return (!p.mime || rule.types.includes(p.mime)) && (p.size ?? 0) <= rule.size && (!rule.ratio || ratio === null || (ratio >= rule.ratio[0] && ratio <= rule.ratio[1]));
}
type WithVersions = Sized & { versions?: Sized[] };
const distance = (p: Sized, s: Shape) => {
  const { width, height } = shape(s);
  return p.width && p.height ? Math.abs(Math.log(p.width / p.height / (width / height))) : Infinity;
};
/** Google's pictures are a few pixels off, so a small difference is the same shape. */
const NEAR = 0.05;

/** The shape a picture has, or the closest one. */
export const shapeOf = (p: Sized): Shape => SHAPE_IDS.reduce((a, b) => (distance(p, b) < distance(p, a) ? b : a));

/** The shapes that suit a video at this place. null: every one. */
export const filmShapes = (spot: string): Shape[] | null => FILMS[spot] ?? null;
export const hasShape = (p: Sized, s: Shape): boolean => distance(p, s) < NEAR;

/** A picture or a video can exist in several shapes. This is the one that a network gets. */
export function pictureFor<T extends WithVersions>(network: string, picture: T, placed?: Placed): T | NonNullable<T["versions"]>[number] {
  if (!picture.versions?.length) return picture;
  const every: Sized[] = [picture, ...picture.versions];
  const spot = spotOf(network, placed);
  if (picture.mime?.startsWith("video/")) {
    const wish = placed?.shape && placed.shape !== "same" ? [placed.shape as Shape] : placed?.shape === "same" ? null : filmShapes(spot);
    // The video as the owner made it comes first, whenever it suits.
    if (!wish || (!placed?.shape && wish.some((s) => hasShape(picture, s)))) return picture;
    for (const s of wish) { const found = every.find((p) => hasShape(p, s)); if (found) return found; }
    return picture;
  }
  const usable = every.filter((p) => fits(spot, p));
  const all = usable.length ? usable : every;
  const liked = shapesFor(spot);
  for (const s of liked) {
    const found = all.find((p) => distance(p, s) < NEAR);
    if (found) return found;
  }
  return all.reduce((a, b) => (distance(b, liked[0]!) < distance(a, liked[0]!) ? b : a));
}

/** Of a cover in several shapes, the one that lies closest to the video. */
export function coverFor<T extends WithVersions>(cover: T, film: Sized | null | undefined): T | NonNullable<T["versions"]>[number] {
  if (!cover.versions?.length || !film?.width || !film.height) return cover;
  const off = (p: Sized) => (p.width && p.height ? Math.abs(Math.log(p.width / p.height / (film.width! / film.height!))) : Infinity);
  return [cover as Sized, ...cover.versions].reduce((a, b) => (off(b) < off(a) ? b : a));
}

/** Shapes that are still missing before a picture suits all these networks. */
export function missingShapes(networks: string[], picture: WithVersions): Shape[] {
  if (!picture.width || !picture.height) return [];
  const all = [picture, ...(picture.versions ?? [])];
  return suggestMissing(networks.filter((n) => !shapesFor(n).some((s) => all.some((p) => distance(p, s) < NEAR))));
}
const suggestMissing = (networks: string[]) => (networks.length ? suggestShapes(networks) : []);
