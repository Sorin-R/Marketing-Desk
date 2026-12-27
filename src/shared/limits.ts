import type { Limits } from "./types.ts";

const HASHTAGS = /(?<![\p{L}\p{N}_&/])#[\p{L}\p{N}_]+/gu;
const URLS = /https?:\/\/[^\s<>"]+/g;
const LINKS = /(?:https?:\/\/|www\.)[^\s<>"]+/gi;
const EMOJI = /\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20e3/u;
const utf8 = new TextEncoder();
/** What X turns into a link, also without https in front. A short name such as "it.so" stays text there. */
const X_LINKS = /https?:\/\/[^\s<>"]+|(?<![\p{L}\p{N}@#$_./-])(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+(?:(?:com|net|org|info|biz|app|dev|shop|store|online|site|blog|cafe|restaurant|io|co|tv)(?![\p{L}\p{N}-])(?:\/[^\s<>"]*)?|[a-z]{2}(?![\p{L}\p{N}-])\/[^\s<>"]*)|(?<![\p{L}\p{N}@#$_./-])(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.){2,}[a-z]{2}(?![\p{L}\p{N}-])/giu;
export const hasXLink = (text: string): boolean => text.search(X_LINKS) >= 0;
/** X's own table: these count as one, everything else as two. */
const light = (c: number) => c <= 4351 || (c >= 8192 && c <= 8205) || (c >= 8208 && c <= 8223) || (c >= 8242 && c <= 8247);
const segmenter = new Intl.Segmenter("en", { granularity: "grapheme" });

/** Length the way the network counts it. */
export function textLength(text: string, limits: Pick<Limits, "count" | "linkLength">): number {
  if (limits.count === "weighted") {
    let n = 0;
    for (const { segment } of segmenter.segment(text.normalize("NFC").replace(X_LINKS, "x".repeat(limits.linkLength ?? 23)))) n += EMOJI.test(segment) ? 2 : [...segment].reduce((sum, c) => sum + (light(c.codePointAt(0)!) ? 1 : 2), 0);
    return n;
  }
  const counted = limits.linkLength ? text.replace(URLS, "x".repeat(limits.linkLength)) : text;
  if (limits.count !== "graphemes" && limits.count !== "emojiBytes") return counted.length;
  let n = 0;
  for (const { segment } of segmenter.segment(counted)) n += limits.count === "graphemes" ? 1 : EMOJI.test(segment) ? utf8.encode(segment).length : [...segment].length;
  return n;
}

export const textLimit = (limits: Limits, hasMedia: boolean) => (hasMedia && limits.textWithMedia ? limits.textWithMedia : limits.text);

const size = (bytes: number) => (bytes >= 1e6 ? `${+(bytes / 1e6).toFixed(1)} MB` : `${Math.round(bytes / 1e3)} KB`);

/** What is wrong with the text alone. */
export function textProblems(name: string, limits: Limits, post: { title: string; text: string }, media: number): string[] {
  const out: string[] = [];
  const max = textLimit(limits, media > 0);
  const length = textLength(post.text, limits);
  if (length > max) out.push(`${name}: the text is ${length - max} characters too long (limit ${max}${media && limits.textWithMedia ? " with media" : ""}).`);
  if (!post.text.trim() && (!media || limits.needsTitle)) out.push(`${name}: the text is empty.`);
  if (limits.needsTitle && !post.title.trim()) out.push(`${name}: a title is needed.`);
  if (limits.title && post.title.trim().length > limits.title) out.push(`${name}: the title is ${post.title.trim().length - limits.title} characters too long (limit ${limits.title}).`);
  const signs = [...(limits.without ?? "")].filter((s) => (post.title + post.text).includes(s));
  if (signs.length) out.push(`${name}: it does not take the sign ${signs.join(" or ")}. Use other words.`);
  const hashtags = limits.hashtags ? (post.text.match(HASHTAGS)?.length ?? 0) : 0;
  if (limits.hashtags && hashtags > limits.hashtags) out.push(`${name}: at most ${limits.hashtags} hashtags. The text has ${hashtags}.`);
  const links = limits.links ? new Set(post.text.match(LINKS)?.map((l) => l.replace(/[.,;:!?)]+$/, ""))).size : 0;
  if (limits.links && links > limits.links) out.push(`${name}: at most ${limits.links} links. The text has ${links}.`);
  return out;
}

/** Everything that would make the network refuse this post, in plain words. */
export function findProblems(name: string, limits: Limits, post: { title: string; text: string; media: { name: string; mime: string; size: number; width?: number | null; height?: number | null }[] }): string[] {
  const out = textProblems(name, limits, post, post.media.length);
  if (limits.noMedia && post.media.length) return [...out, `${name}: ${limits.noMedia}`];
  if (limits.needsMedia && !post.media.length) out.push(`${name}: add a ${limits.mediaTypes.every((t) => t.startsWith("video/")) ? "video" : "picture"} first.`);
  if (limits.videoAlone && post.media.length > 1 && post.media.some((m) => m.mime.startsWith("video/"))) out.push(`${name}: a video must be the only file in the post.`);
  if (limits.gifAlone && post.media.length > 1 && post.media.some((m) => m.mime === "image/gif")) out.push(`${name}: a GIF must be the only file in the post.`);
  if (post.media.length > limits.media) out.push(`${name}: at most ${limits.media} ${limits.media === 1 ? "file" : "files"}.`);
  for (const m of post.media) {
    if (!limits.mediaTypes.includes(m.mime)) out.push(`${name}: it does not accept ${m.name} (${m.mime.split("/")[1]}).`);
    else {
      const max = m.mime.startsWith("video/") ? (limits.videoSize ?? limits.mediaSize) : limits.mediaSize;
      if (m.size > max) out.push(`${name}: ${m.name} is ${size(m.size)}. The limit is ${size(max)}.`);
      else if (limits.ratio && !m.mime.startsWith("video/") && m.width && m.height && (m.width / m.height < limits.ratio[0] || m.width / m.height > limits.ratio[1])) out.push(`${name}: ${m.name} is too ${m.width / m.height < limits.ratio[0] ? "tall" : "wide"}.`);
      else if (limits.pixels && m.width && m.height && !m.mime.startsWith("video/") && m.width * m.height > limits.pixels) out.push(`${name}: ${m.name} has ${Math.ceil((m.width * m.height) / 1e6)} million pixels. The limit is ${Math.floor(limits.pixels / 1e6)} million, so make it smaller first.`);
    }
  }
  return out;
}
