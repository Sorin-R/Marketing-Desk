/** Videos from an address, and the search by keywords. Shared by the server and the web interface. */

/** The free program that gets a video from its address. The app downloads it when the owner says so. */
export const HELPER = { name: "yt-dlp", home: "https://github.com/yt-dlp/yt-dlp", from: "github.com/yt-dlp" } as const;
export const MOST_KEYWORDS = 5;
export const MOST_KEYWORD = 80;

export interface HelperView {
  /** It is on this computer and can be used. */
  here: boolean;
  version: string | null;
  /** What the app is doing with it right now. */
  working: string | null;
  problem: string | null;
  /** There is one for this kind of computer. */
  possible: boolean;
}

/** What stands beside a video. */
export interface LinkInfo {
  url: string;
  /** Such as TikTok. */
  network: string;
  /** Short, for a list. */
  name: string;
  /** Its title and the text of the post. Empty if there is none. */
  title: string;
  by: string; byUrl: string | null;
  at: number | null; seconds: number | null;
  views: number | null; likes: number | null; comments: number | null;
}
export interface LinkView {
  id: string;
  state: "working" | "ready" | "failed";
  problem: string | null;
  info: LinkInfo | null;
  /** Some networks keep the picture and the sound in two files. */
  files: { kind: "video" | "sound"; type: string; size: number }[];
  /** The channel belongs to this competitor. */
  competitorId: number | null;
}

export interface FoundVideo { url: string; title: string; by: string; byUrl: string | null; at: number | null; seconds: number | null; views: number | null; /** The keywords that led to it. */ words: string[] }
export interface FoundChannel { url: string; name: string; /** So many of the found videos are theirs. */ videos: number; /** Of all these together. */ views: number | null; words: string[]; best: { url: string; title: string } | null; competitorId: number | null }
export interface KeywordView {
  helper: HelperView;
  working: string | null;
  problem: string | null;
  last: { words: string; where: string; at: number; channels: FoundChannel[]; videos: FoundVideo[] } | null;
}

/** All web addresses in a text, if there is nothing else in it. */
export function linksIn(text: string): string[] {
  const parts = text.trim().split(/[\s,]+/).filter(Boolean);
  const full = parts.map((p) => (/^https?:\/\//i.test(p) ? p : /^[\w-]+(\.[\w-]+)+\/\S/.test(p) ? `https://${p}` : ""));
  return full.length > 0 && full.every((p) => p && URL.canParse(p)) ? [...new Set(full)] : [];
}
/** Several keywords stand between commas or in lines of their own. */
export const keywordsIn = (text: string): string[] => [...new Map(text.split(/[,;\n]+/).map((w) => w.replace(/\s+/g, " ").trim()).filter(Boolean).map((w) => [w.toLowerCase(), w])).values()];

/** The networks in which people look for videos, by their address. */
const NETWORKS: [RegExp, string][] = [
  [/(^|\.)tiktok\.com$/, "TikTok"], [/(^|\.)instagram\.com$/, "Instagram"], [/(^|\.)(youtube\.com|youtu\.be)$/, "YouTube"], [/(^|\.)(facebook\.com|fb\.watch|fb\.com)$/, "Facebook"], [/(^|\.)(x|twitter)\.com$/, "X"],
  [/(^|\.)linkedin\.com$/, "LinkedIn"], [/(^|\.)pinterest\.[a-z.]+$|^pin\.it$/, "Pinterest"], [/(^|\.)vimeo\.com$/, "Vimeo"], [/(^|\.)(reddit\.com|redd\.it)$/, "Reddit"], [/(^|\.)threads\.(com|net)$/, "Threads"], [/(^|\.)snapchat\.com$/, "Snapchat"],
];
export function networkOf(url: string): string {
  if (!URL.canParse(url)) return "";
  const host = new URL(url).hostname.toLowerCase();
  return NETWORKS.find(([at]) => at.test(host))?.[1] ?? host.replace(/^(www|m)\./, "");
}

/** The address of somebody's profile, where many videos stand. */
export function isProfile(address: string): boolean {
  const url = new URL(address), network = networkOf(address), parts = url.pathname.split("/").filter(Boolean);
  if (network === "YouTube") return /(^|\.)youtube\.com$/.test(url.hostname) && (parts.length === 0 || /^(@.*|channel|c|user|playlist|results)$/.test(parts[0]!));
  // Short addresses such as vm.tiktok.com/ZM123 have one part too.
  if (network === "TikTok") return parts.length < 2 && !/^v[a-z]\./.test(url.hostname);
  if (network === "Instagram" || network === "X") return parts.length < 2;
  if (network === "Facebook") return !/fb\.watch$/.test(url.hostname) && parts.length < 2 && !["v", "story_fbid", "fbid"].some((k) => url.searchParams.has(k));
  return false;
}
