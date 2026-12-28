import type { CardsView } from "./cards.ts";
import type { EventView, MarketView, WatchView } from "./events.ts";
import { ENOUGH_POSTS, type Numbers, responses } from "./results.ts";

/** Other businesses whose public posts and pages the owner wants to see. Shared by the server and the web interface. */

const INFO = {
  // The app reads these.
  instagram: "Instagram", youtube: "YouTube", bluesky: "Bluesky", mastodon: "Mastodon", feed: "News on the website", page: "Page on the website", site: "New pages on the website",
  // These do not let an app read the posts of others. The page has a link, and the owner looks there.
  facebook: "Facebook", tiktok: "TikTok", linkedin: "LinkedIn", x: "X", threads: "Threads", pinterest: "Pinterest", snapchat: "Snapchat", telegram: "Telegram",
  // No place of theirs, and never on the screen. The prices and offers of what the owner added hang on it, so that they stand beside those of their pages.
  found: "What you added",
} as const;
export type PlaceKind = keyof typeof INFO;
export const PLACE_NAMES: Record<PlaceKind, string> = INFO;
export const PLACE_KINDS = Object.keys(INFO) as PlaceKind[];

const READ: readonly PlaceKind[] = ["instagram", "youtube", "bluesky", "mastodon", "feed", "page", "site"];
export const isRead = (kind: PlaceKind): boolean => READ.includes(kind);
/** The app may compare the numbers of these. YouTube allows apps to show its numbers, but not to calculate with them. */
const COMPARED: readonly PlaceKind[] = ["instagram", "bluesky", "mastodon"];
export const isCompared = (kind: PlaceKind): boolean => COMPARED.includes(kind);
/** The app reads them with the owner's own connection to the same network. */
export const NEEDS_OWN: readonly PlaceKind[] = ["instagram", "youtube"];

/** On these the AI can look for profiles of competitors, as far as search engines know them. */
export const PROFILE_KINDS = ["instagram", "facebook", "tiktok", "x", "snapchat", "linkedin", "threads", "pinterest"] as const satisfies readonly PlaceKind[];
export type ProfileKind = (typeof PROFILE_KINDS)[number];

export const MOST_COMPETITORS = 30;
export const MOST_PLACES = 12;
/** Pages of their website. Each one is one more visit a day. */
export const MOST_PAGES = 5;
/** So far back the page looks. */
export const LOOK_BACK_DAYS = 28;

/** One place where a competitor is, by the name that the network knows. */
export interface Spot { kind: PlaceKind; handle: string; url: string }

const NOT_NAMES = /^(p|reel|reels|explore|stories|accounts|about|legal|privacy|share|sharer|sharer\.php|share\.php|dialog|plugins|tr|intent|hashtag|search|home|login|watch|embed|playlist|results|feed|shorts|pin|i|s|joinchat|addstickers|help|policies|groups|events|pages|people|business|tv|directory|developer|ads|settings|jobs|company|school|in|profile\.php)$/i;

/** Finds out which place an address or a link is. null: it is no channel that the app knows. */
export function spotFrom(address: string): Spot | null {
  const text = address.trim();
  if (!text || /\s/.test(text)) return null;
  // name@server, as Mastodon writes it.
  const fedi = /^@?([\w.-]+)@([a-z\d.-]+\.[a-z]{2,})$/i.exec(text);
  if (fedi && text.startsWith("@")) return { kind: "mastodon", handle: `${fedi[1]}@${fedi[2]!.toLowerCase()}`, url: `https://${fedi[2]!.toLowerCase()}/@${fedi[1]}` };
  const full = /^https?:\/\//i.test(text) ? text : `https://${text}`;
  if (!URL.canParse(full)) return null;
  const url = new URL(full);
  const host = url.hostname.toLowerCase().replace(/^(www|m|mobile|web|[a-z]{2}-[a-z]{2}|[a-z]{2})\.(?=(instagram|facebook|youtube|tiktok|linkedin|twitter|x|threads|pinterest|snapchat)\.)/, "");
  const parts = url.pathname.split("/").filter(Boolean).map((p) => { try { return decodeURIComponent(p); } catch { return p; } });
  const [first = "", second = ""] = parts;
  const name = first.replace(/^@/, "");
  const usable = (n: string) => /^[\p{L}\p{N}._-]{1,100}$/u.test(n) && !NOT_NAMES.test(n);
  const spot = (kind: PlaceKind, handle: string, link: string): Spot | null => ({ kind, handle, url: link });

  if (host === "instagram.com") return /^[\w.]{1,30}$/.test(name) && usable(name) ? spot("instagram", name.toLowerCase(), `https://www.instagram.com/${name.toLowerCase()}/`) : null;
  if (host === "youtube.com") {
    if (first === "channel" && /^UC[\w-]{22}$/.test(second)) return spot("youtube", second, `https://www.youtube.com/channel/${second}`);
    if ((first === "user" || first === "c") && usable(second)) return spot("youtube", first === "user" ? `user/${second}` : `@${second}`, `https://www.youtube.com/${first}/${encodeURIComponent(second)}`);
    return first.startsWith("@") && usable(name) ? spot("youtube", `@${name}`, `https://www.youtube.com/@${encodeURIComponent(name)}`) : null;
  }
  if (host === "bsky.app") return first === "profile" && /^(did:[a-z]+:[\w.:-]+|[a-z\d.-]+)$/i.test(second) ? spot("bluesky", second.toLowerCase(), `https://bsky.app/profile/${second.toLowerCase()}`) : null;
  if (host === "facebook.com" || host === "fb.com") {
    if (first === "profile.php" && /^\d+$/.test(url.searchParams.get("id") ?? "")) return spot("facebook", url.searchParams.get("id")!, `https://www.facebook.com/profile.php?id=${url.searchParams.get("id")}`);
    // The newer form for pages without a name of their own: /p/The-Ladle-61550000000000
    const numbered = first === "p" && /-(\d{6,})$/.exec(second)?.[1];
    if (numbered) return spot("facebook", numbered, `https://www.facebook.com/p/${encodeURIComponent(second)}/`);
    const page = first === "pages" || first === "people" ? parts[2] : name;
    return page && (usable(page) || /^\d+$/.test(page)) ? spot("facebook", page, `https://www.facebook.com/${encodeURIComponent(page)}`) : null;
  }
  if (host === "tiktok.com") return first.startsWith("@") && usable(name) ? spot("tiktok", name, `https://www.tiktok.com/@${encodeURIComponent(name)}`) : null;
  if (host === "linkedin.com") return ["company", "school", "in", "showcase"].includes(first) && second ? spot("linkedin", `${first}/${second}`, `https://www.linkedin.com/${first}/${encodeURIComponent(second)}/`) : null;
  if (host === "x.com" || host === "twitter.com") return /^\w{1,15}$/.test(name) && usable(name) ? spot("x", name, `https://x.com/${name}`) : null;
  if (host === "threads.com" || host === "threads.net") return first.startsWith("@") && usable(name) ? spot("threads", name, `https://www.threads.com/@${name}`) : null;
  if (/^pinterest\.[a-z.]{2,6}$/.test(host)) return usable(name) ? spot("pinterest", name, `https://www.pinterest.com/${encodeURIComponent(name)}/`) : null;
  if (host === "snapchat.com" || host === "story.snapchat.com") {
    const who = first === "add" || first === "s" ? second : first.startsWith("@") ? name : "";
    return /^[a-z][\w.-]{1,30}$/i.test(who) ? spot("snapchat", who.toLowerCase(), `https://www.snapchat.com/add/${who.toLowerCase()}`) : null;
  }
  if (host === "t.me" || host === "telegram.me") return usable(name) ? spot("telegram", name, `https://t.me/${name}`) : null;
  return null;
}

/** One name for a website or a profile, however its address is written. */
export function sameKey(address: string): string {
  const s = spotFrom(address);
  if (s) return `${s.kind}:${s.handle.toLowerCase()}`;
  const full = /^https?:\/\//i.test(address.trim()) ? address.trim() : `https://${address.trim()}`;
  return address.trim() && URL.canParse(full) ? new URL(full).hostname.toLowerCase().replace(/^www\./, "") : "";
}

/** An address such as https://some.server/@name is how Mastodon writes a profile. Others do too, so the app still has to ask that server. */
export function maybeMastodon(address: string): Spot | null {
  if (spotFrom(address) || !URL.canParse(address)) return null;
  const url = new URL(address);
  const name = /^\/@([\w.-]{1,100})\/?$/.exec(url.pathname)?.[1];
  return name && !/(^|\.)(medium\.com|youtube\.com|tiktok\.com|threads\.(com|net)|instagram\.com|flipboard\.com|substack\.com)$/i.test(url.hostname) ? { kind: "mastodon", handle: `${name}@${url.host.toLowerCase()}`, url: `${url.origin}/@${name}` } : null;
}

/** What kind of post it is, in the words of the screen. */
export const FORMS = { text: "Text", picture: "Picture", video: "Video", article: "Article" } as const;
export type Form = keyof typeof FORMS;

export interface Counted { at: number; readAt: number; numbers: Numbers }
const DAY = 86_400_000;

/** The one in the middle: half of the others are higher. One post that went around the world does not move it. */
export function middle(list: number[]): number {
  const s = list.toSorted((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

/** Posts count once they were online for two days when the app last looked, so that a new one does not look weak. */
const ripe = (p: Counted): boolean => p.readAt - p.at >= 2 * DAY && p.numbers.likes !== undefined;

/** The usual responses of a post in one channel. null: too few posts to say. */
export function usualOf(posts: Counted[]): number | null {
  const list = posts.filter(ripe).map((p) => responses(p.numbers));
  return list.length < ENOUGH_POSTS ? null : middle(list);
}

/** How many times the usual a post got. Also a new post can be far ahead already, but never behind. */
export function timesUsual(p: Counted, usual: number | null): number | null {
  if (!usual || p.numbers.likes === undefined) return null;
  const times = responses(p.numbers) / usual;
  return ripe(p) || times >= 1 ? times : null;
}
/** Twice as many as usual, and not only because the usual is one or two. */
export const standsOut = (p: Counted, usual: number | null): boolean => (timesUsual(p, usual) ?? 0) >= 2 && responses(p.numbers) - usual! >= 5;

/** Posts in a week, over the last four weeks. A network gives only the newest posts, so for busy channels the time is shorter. */
export function perWeek(at: number[], now: number): number | null {
  if (!at.length) return null;
  const days = Math.min(LOOK_BACK_DAYS, Math.max(7, (now - Math.min(...at)) / DAY));
  return at.filter((t) => t > now - days * DAY - 1 && t <= now + DAY).length / (days / 7);
}

/** Lines that are new on a page, and lines that are gone. Their order does not matter, so a list that turns is no change. */
export function differences(before: string[], after: string[]): { gone: string[]; added: string[] } {
  const count = new Map<string, number>();
  for (const l of before) count.set(l, (count.get(l) ?? 0) + 1);
  const added = after.filter((l) => { const n = count.get(l) ?? 0; if (n) count.set(l, n - 1); return !n; });
  const gone = before.filter((l) => { const n = count.get(l) ?? 0; if (n) count.set(l, n - 1); return !!n; });
  return { gone, added };
}

export interface PlaceView extends Spot {
  id: number;
  name: string;
  followers: number | null;
  /** Since the app began to look, 28 days at most. */
  gained: number | null;
  /** All posts that the channel ever published, if the network tells. */
  total: number | null;
  perWeek: number | null;
  usual: number | null;
  readAt: number | null;
  /** Why something is missing, in words for the owner. */
  note: string | null;
}
export interface CompetitorView { id: number; name: string; site: string; about: string; places: PlaceView[]; /** The newest post anywhere. */ lastPost: number | null }
export interface TheirPost {
  id: number; competitorId: number; competitor: string; placeId: number; kind: PlaceKind; at: number; text: string; url: string | null; form: Form; numbers: Numbers;
  /** How many times the usual responses of the same channel. null: not known, or not allowed to be calculated. */
  times: number | null;
  best: boolean;
}
export interface TheirChange { id: number; competitorId: number; competitor: string; url: string; at: number; gone: string[]; added: string[] }

/** One line of the comparison in one network. */
export interface Side { competitorId: number | null; name: string; /** The channel, as the numbers of the trade know it. */ place: string; followers: number | null; gained: number | null; perWeek: number | null; usual: number | null }
export interface Comparison { kind: PlaceKind; name: string; sides: Side[] }

export interface Gap { topic: string; why: string; brief: string }
export interface Summary {
  at: number; local: string; cost: number | null; summary: string;
  competitors: { id: number; name: string; did: string; worked: string }[];
  /** What the business could say and none of them talked about. */
  gaps: Gap[];
}
export type SummaryNeed = "ai" | "business" | "posts";

/** A business that the AI found in the web. The app has opened its website itself. */
export interface Suggestion {
  /** The website. Without one, the address of the first profile. */
  site: string; name: string;
  /** Found by its profiles on social networks. */
  spots?: Spot[];
  /** What the website says about itself, if it does. */
  about: string;
  why: string;
  /** The page on which the search found it. */
  source: string | null;
  /** The website is there, but it turns programs away. Or: the search did not show the profile itself. */
  unread: boolean;
}
export type FinderNeed = "ai" | "search" | "business";
export interface FinderView {
  /** What the app is doing right now. */
  working: string | null;
  problem: string | null;
  needs: FinderNeed[];
  /** What the last search found and nobody has decided about yet. */
  found: { at: number; /** Dollars. null: not known. */ cost: number | null; /** Paid with a subscription. */ plan: boolean; wish: string; /** The networks, when it looked for profiles. */ on: ProfileKind[]; dropped: number; list: Suggestion[] } | null;
  /** The AI that searches. */
  by: { label: string; model: string; plan: boolean; most: number; /** Dollars, from and to. null: the price of the model is not known. */ rough: [number, number] | null } | null;
  /** So many competitors can still be added. */
  room: number;
}

export interface CompetitorsPage {
  /** What the owner added, and how many of these wait for an answer whose they are. */
  finds: { count: number; asks: number };
  finder: FinderView;
  watch: WatchView;
  competitors: CompetitorView[];
  comparisons: Comparison[];
  /** Posts that did much better than usual, the best first. */
  best: TheirPost[];
  newest: TheirPost[];
  changes: TheirChange[];
  summary: Summary | null;
  /** People speak much more than usual of the own business. */
  talk: { week: number; usual: number } | null;
  weekly: { on: boolean; weekday: number; at: string; next: string | null };
  /** What the app is doing for the summary right now. */
  writing: string | null;
  problem: string | null;
  needs: SummaryNeed[];
  /** The app is looking at the channels right now. */
  reading: boolean;
}
export interface CompetitorPage { competitor: CompetitorView; posts: TheirPost[]; changes: TheirChange[]; /** The newest first, within one year. */ events: EventView[]; market: MarketView; cards: CardsView; reading: boolean }

/** What the app found on a website, before the owner says which of it is right. */
export interface FoundCompetitor {
  name: string; site: string; about: string;
  spots: (Spot & { note?: string })[];
  pages: { url: string; label: string }[];
  /** Why the website itself could not be read. */
  note: string | null;
}

/** Places with everything that a business pays to show. The owner looks there in the browser. */
export const adLinks = (c: { name: string; site: string }): { name: string; url: string }[] => [
  { name: "Ads on Facebook and Instagram", url: `https://www.facebook.com/ads/library/?${new URLSearchParams({ active_status: "active", ad_type: "all", country: "ALL", search_type: "keyword_unordered", q: c.name })}` },
  ...(URL.canParse(c.site) ? [{ name: "Ads on Google", url: `https://adstransparency.google.com/?${new URLSearchParams({ region: "anywhere", domain: new URL(c.site).hostname.replace(/^www\./, "") })}` }] : []),
  { name: "Ads on TikTok", url: `https://library.tiktok.com/ads?${new URLSearchParams({ region: "all", adv_name: c.name, query_type: "1" })}` },
  { name: "Ads on LinkedIn", url: `https://www.linkedin.com/ad-library/search?${new URLSearchParams({ accountOwner: c.name })}` },
];
