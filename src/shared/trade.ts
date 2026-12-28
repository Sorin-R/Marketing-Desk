/** What works in the trade of the business: the public posts of all competitors beside the own ones. Only counting, no AI and no screen. */
import { bestTimes, type Bucket, type TimeCell } from "./board.ts";
import { type Form, middle, type PlaceKind, type Side } from "./competitors.ts";
import { ENOUGH_POSTS, type Numbers, responses, type WorksGroup } from "./results.ts";

const DAY = 86_400_000;
export const TRADE_PERIODS = [28, 90, 365] as const;
/** So many posts are needed before the app says that a topic or a hashtag works. */
export const ENOUGH_ALIKE = 3;
export const MOST_TOPICS = 12;
/** Longer names do not fit into the table. */
export const LONGEST_TOPIC = 60;

export interface TradePost {
  /** "t12" for one of theirs, "o34" for an own one in one channel. */
  id: string;
  /** null: the own business. */
  who: number | null;
  name: string;
  kind: PlaceKind;
  /** One channel of one business. Posts are only compared with others in the same one. */
  place: string;
  at: number;
  /** When its numbers were read. */
  readAt: number;
  /** On the clock of the business. */
  local: string;
  text: string;
  form: Form;
  numbers: Numbers;
  url: string | null;
  topic: number | null;
}
export interface JudgedPost extends TradePost {
  responses: number | null;
  /** How many times the usual responses of the same channel. null: too few posts to say, or too new. */
  times: number | null;
  tags: string[];
  /** Far more views than usual, and hardly more likes: maybe somebody paid for it. Never sure. */
  paid: { views: number; usual: number } | null;
}

/** Hashtags in any language, each once. "#1" is a number, and "page#top" is an address. */
export const tagsOf = (text: string): string[] => [...new Set([...text.matchAll(/(?<![\p{L}\p{N}\p{M}&/#])#([\p{L}\p{N}\p{M}_]{2,60})/gu)].map((m) => m[1]!.toLowerCase()).filter((t) => /\p{L}/u.test(t)))];

const settled = (p: TradePost): boolean => p.readAt - p.at >= 2 * DAY && p.numbers.likes !== undefined;

/** Looks at every post beside the others in its own channel, because 20 likes are much in one and little in another. */
export function judge(posts: TradePost[]): JudgedPost[] {
  return [...Map.groupBy(posts, (p) => p.place).values()].flatMap((list) => {
    const known = list.filter(settled).map((p) => responses(p.numbers));
    const usual = known.length < ENOUGH_POSTS ? null : middle(known);
    const seen = Map.groupBy(list.filter((p) => settled(p) && p.numbers.views), (p) => p.form);
    return list.map((p): JudgedPost => {
      const got = p.numbers.likes === undefined ? null : responses(p.numbers);
      const alike = seen.get(p.form) ?? [], views = alike.length < ENOUGH_POSTS ? null : middle(alike.map((x) => x.numbers.views!));
      const paid = views !== null && usual !== null && got !== null && settled(p) && (p.numbers.views ?? 0) >= 4 * views && p.numbers.views! - views >= 500 && got <= 1.5 * usual;
      return { ...p, responses: got, times: usual && got !== null && settled(p) ? got / usual : null, tags: tagsOf(p.text), paid: paid ? { views: p.numbers.views!, usual: Math.round(views) } : null };
    });
  });
}

/** Some posts of one side. `times`: the one in the middle, null while there are too few. */
export interface Lot { posts: number; times: number | null }
const lot = (list: JudgedPost[], enough = ENOUGH_ALIKE): Lot => {
  const known = list.flatMap((p) => p.times ?? []);
  return { posts: list.length, times: known.length < enough ? null : middle(known) };
};
const theirs = (list: JudgedPost[]) => list.filter((p) => p.who !== null), mine = (list: JudgedPost[]) => list.filter((p) => p.who === null);
const names = (list: JudgedPost[]) => [...new Set(list.map((p) => p.name))].sort((a, b) => a.localeCompare(b));

export interface TopicRow { id: number; name: string; theirs: Lot; mine: Lot; /** Who talks about it. */ who: string[]; /** Posts in the last 28 days. */ lately: { theirs: number; mine: number }; /** What did best about it, if one form is clearly ahead. */ form: Form | null }
export function topicRows(posts: JudgedPost[], topics: { id: number; name: string }[], now: number): TopicRow[] {
  return topics.map(({ id, name }) => {
    const all = posts.filter((p) => p.topic === id), them = theirs(all);
    const forms = [...Map.groupBy(them, (p) => p.form)].map(([form, list]) => ({ form, ...lot(list) })).filter((f) => f.times !== null).sort((a, b) => b.times! - a.times!);
    return {
      id, name, theirs: lot(them), mine: lot(mine(all)), who: names(them), lately: { theirs: them.filter((p) => p.at > now - 28 * DAY).length, mine: mine(all).filter((p) => p.at > now - 28 * DAY).length },
      form: forms[0] && forms[0].times! >= 1.2 && (forms.length === 1 || forms[0].times! >= 1.2 * forms[1]!.times!) ? forms[0].form : null,
    };
  }).sort((a, b) => (b.theirs.times ?? -1) - (a.theirs.times ?? -1) || b.theirs.posts - a.theirs.posts);
}
/** It does clearly better than usual for them, and the business has not talked about it lately. */
export const worthTrying = (t: TopicRow): boolean => (t.theirs.times ?? 0) >= 1.2 && t.lately.mine === 0;

export interface TagRow { tag: string; theirs: Lot; mine: Lot; who: string[] }
export function tagRows(posts: JudgedPost[], most = 40): TagRow[] {
  const by = new Map<string, JudgedPost[]>();
  for (const p of posts) for (const t of p.tags) by.set(t, [...(by.get(t) ?? []), p]);
  return [...by].filter(([, list]) => list.length > 1).map(([tag, list]) => ({ tag, theirs: lot(theirs(list)), mine: lot(mine(list)), who: names(theirs(list)) }))
    .sort((a, b) => b.theirs.posts - a.theirs.posts || b.mine.posts - a.mine.posts || a.tag.localeCompare(b.tag)).slice(0, most);
}

export const LENGTHS = ["Short, up to 80 letters", "Middle, up to 300 letters", "Long, more than 300 letters"] as const;
export const lengthOf = (text: string): (typeof LENGTHS)[number] => LENGTHS[text.length <= 80 ? 0 : text.length <= 300 ? 1 : 2];
const FORM_NAMES: Record<Form, string> = { text: "Only words", picture: "With a picture", video: "With a video", article: "Article" };
const tagCount = (n: number) => (n === 0 ? "No hashtags" : n <= 3 ? "1 to 3 hashtags" : n <= 9 ? "4 to 9 hashtags" : "10 or more hashtags");

/** How their posts are made, next to what is usual in the same channel: 0.4 means 40% more. Only where there is something to compare. */
export function groupsOf(posts: JudgedPost[]): WorksGroup[] {
  const known = theirs(posts).filter((p) => p.times !== null);
  const group = (title: string, label: (p: JudgedPost) => string): WorksGroup => ({ title, items: [...Map.groupBy(known, label)].filter(([, list]) => list.length >= ENOUGH_ALIKE).map(([name, list]) => ({ label: name, posts: list.length, change: middle(list.map((p) => p.times!)) - 1 })).sort((a, b) => b.change - a.change) });
  return [
    group("Form", (p) => FORM_NAMES[p.form]), group("Length of the text", (p) => lengthOf(p.text)), group("Hashtags", (p) => tagCount(p.tags.length)), group("A question to the reader", (p) => (/[?？؟]/.test(p.text.replace(/https?:\S+/g, "")) ? "Asks something" : "Asks nothing")),
  ].filter((g) => g.items.length > 1);
}
export const timesOf = (posts: JudgedPost[]): TimeCell[] => bestTimes(theirs(posts).map((p) => ({ sentLocal: p.local, compared: p.times === null ? null : p.times - 1 })));

/** One channel of one business in the big table. */
export interface ChannelRow {
  who: number | null; name: string; kind: PlaceKind; channel: string;
  followers: number | null; gained: number | null; /** Followers gained in 28 days, in percent. */ growth: number | null; perWeek: number | null; usual: number | null;
  /** Usual responses for every 100 followers, so that a small channel can be compared with a large one. */
  rate: number | null;
  posts: number; responses: number; /** Posts with at least twice the usual. */ hits: number; /** In percent. */ videos: number | null; tags: number | null;
  /** Its part of all responses in this network, in percent. */
  share: number | null;
}
const perHundred = (usual: number | null, followers: number | null) => (usual === null || !followers ? null : (usual / followers) * 100);
export function channelRows(posts: JudgedPost[], sides: { kind: PlaceKind; name: string; sides: Side[] }[]): ChannelRow[] {
  return sides.flatMap(({ kind, name, sides: list }) => {
    const all = posts.filter((p) => p.kind === kind), sum = all.reduce((a, p) => a + (p.responses ?? 0), 0);
    return list.map((s): ChannelRow => {
      const own = all.filter((p) => p.place === s.place), got = own.reduce((a, p) => a + (p.responses ?? 0), 0);
      const before = s.followers !== null && s.gained !== null ? s.followers - s.gained : null;
      return {
        who: s.competitorId, name: s.name, kind, channel: name, followers: s.followers, gained: s.gained, growth: before ? (s.gained! / before) * 100 : null, perWeek: s.perWeek, usual: s.usual, rate: perHundred(s.usual, s.followers),
        posts: own.length, responses: got, hits: own.filter((p) => (p.times ?? 0) >= 2).length, videos: own.length ? (own.filter((p) => p.form === "video").length / own.length) * 100 : null,
        tags: own.length ? own.reduce((a, p) => a + p.tags.length, 0) / own.length : null, share: sum ? (got / sum) * 100 : null,
      };
    });
  });
}

/** What is usual for all competitors together: the one in the middle. Beside it, the own channel. */
export interface UsualRow { kind: PlaceKind; channel: string; of: number; theirs: { followers: number | null; growth: number | null; perWeek: number | null; usual: number | null; rate: number | null }; mine: UsualRow["theirs"] | null; /** The own part of all responses, in percent. null: no own posts there. */ share: number | null }
export function usualRows(rows: ChannelRow[]): UsualRow[] {
  return [...Map.groupBy(rows, (r) => r.kind)].flatMap(([kind, list]) => {
    const them = list.filter((r) => r.who !== null), own = list.filter((r) => r.who === null);
    if (!them.length) return [];
    const mid = (of: ChannelRow[], key: keyof UsualRow["theirs"]) => { const known = of.flatMap((r) => r[key] ?? []); return known.length ? middle(known) : null; };
    const side = (of: ChannelRow[]) => ({ followers: mid(of, "followers"), growth: mid(of, "growth"), perWeek: mid(of, "perWeek"), usual: mid(of, "usual"), rate: mid(of, "rate") });
    return [{ kind, channel: list[0]!.channel, of: them.length, theirs: side(them), mine: own.length ? side(own) : null, share: own.some((r) => r.posts > 0) ? own.reduce((a, r) => a + (r.share ?? 0), 0) : null }];
    // Networks where the business is present come first.
  }).sort((a, b) => Number(b.mine !== null) - Number(a.mine !== null));
}

/** What one business did, week by week. */
export interface HistoryLine { who: number | null; name: string; posts: number[]; responses: number[]; followers: (number | null)[] }

export interface TradeView {
  days: number; kind: PlaceKind | null;
  /** The networks that the app can compare here. */
  kinds: { kind: PlaceKind; name: string }[];
  /** All posts that these numbers are made of, and since when the app has any. */
  posts: { theirs: number; mine: number }; since: number | null;
  topics: { list: TopicRow[]; at: number | null; cost: number | null; /** Posts that belong to no topic yet. */ unsorted: number; working: string | null; problem: string | null; hasAi: boolean; rough: [number, number] | null };
  tags: TagRow[]; groups: WorksGroup[]; times: TimeCell[]; rows: ChannelRow[]; usual: UsualRow[];
  paid: { id: string; who: number; name: string; channel: string; at: number; text: string; url: string | null; views: number; usual: number; times: number | null }[];
  history: { weeks: Bucket[]; lines: HistoryLine[] };
}
