/** How published posts and their channels did. Shared by the server and the web interface. */
export interface MetricInfo {
  name: string;
  help: string;
  /** Missing: a plain count. */
  unit?: "seconds" | "percent";
  /** A person who saw two posts would count twice, and averages do not add up. So there is no sum over several posts. */
  noSum?: true;
}

/** Everything that some network tells. The order is the order on the screen. */
const INFO = {
  views: { name: "Views", help: "How often it was shown or played. One person can count several times." },
  viewers: { name: "Viewers", help: "How many different people saw it.", noSum: true },
  reach: { name: "Reach", help: "How many different accounts saw it, estimated. Meta prefers Viewers now.", noSum: true },
  likes: { name: "Likes", help: "Likes and all other reactions." },
  comments: { name: "Comments", help: "Comments and replies." },
  shares: { name: "Shares", help: "Shared, reposted or quoted." },
  saves: { name: "Saves", help: "Saved to look at it again." },
  clicks: { name: "Clicks", help: "Clicks anywhere on the post." },
  reposts: { name: "Reposts", help: "Passed on without a word of their own." },
  quotes: { name: "Quotes", help: "Passed on with words of their own." },
  interactions: { name: "All interactions", help: "Everything people did with it, as the network adds it up." },
  engaged: { name: "People who responded", help: "How many different people liked, commented, shared or saved.", noSum: true },
  follows: { name: "New followers", help: "People who started to follow you from here." },
  unfollows: { name: "Lost followers", help: "People who stopped following you." },
  profileVisits: { name: "Profile visits", help: "How often your profile or Page was opened." },
  profileActions: { name: "Profile taps", help: "Taps on the link, phone, email or address in your profile." },
  websiteClicks: { name: "Website taps", help: "Taps on the website link in your profile." },
  videoViews: { name: "Video views", help: "How often your videos were played." },
  watchAverage: { name: "Average watch time", help: "How long people watched it.", unit: "seconds", noSum: true },
  watchTotal: { name: "Total watch time", help: "All watching together, with replays.", unit: "seconds" },
  finished: { name: "Watched to the end", help: "Plays that got to the end, or nearly." },
  replays: { name: "Replays", help: "Watched again by the same person." },
  skipRate: { name: "Skipped early", help: "Plays that stopped within 3 seconds. Lower is better.", unit: "percent", noSum: true },
  storyReplies: { name: "Story replies", help: "Replies to your stories." },
  allViews: { name: "Views with ads", help: "Views everywhere, also in ads and on Facebook." },
  allViewers: { name: "Viewers with ads", help: "Different people everywhere, also in ads.", noSum: true },
  allLikes: { name: "Likes with ads", help: "Likes everywhere, also on ads." },
  allComments: { name: "Comments with ads", help: "Comments everywhere, also on ads." },
  followers: { name: "Followers", help: "People who follow the channel." },
  following: { name: "Following", help: "Accounts that the channel follows." },
  pageLikes: { name: "Page likes", help: "People who like the Page itself." },
  posts: { name: "Posts", help: "Everything the channel has published, also without this app." },
} satisfies Record<string, MetricInfo>;
export type Metric = keyof typeof INFO;
export const METRICS: Record<Metric, MetricInfo> = INFO;
/** Networks have these in common, so channels can be compared by them. */
export const COMMON = ["views", "likes", "comments", "shares", "saves", "clicks"] as const satisfies readonly Metric[];

/** One kind of reaction or click. The network names them, so the app cannot know them all. */
export type Part = `emoji:${string}` | `click:${string}`;
/** The number that the parts belong to. */
export const PART_OF = { emoji: "likes", click: "clicks" } as const;
export const isPart = (key: string): key is Part => key.includes(":");
/** A number that is missing here is not known. That is not the same as 0. */
export type Numbers = Partial<Record<Metric, number>> & { [part: Part]: number };

/** The network's own word, if it has one, or else the usual name. */
export function metricName(key: string, words: Partial<Record<Metric, string>> = {}): string {
  if (!isPart(key)) return words[key as Metric] ?? METRICS[key as Metric]?.name ?? key;
  const name = key.slice(key.indexOf(":") + 1);
  return key.startsWith("click:") ? name.charAt(0).toUpperCase() + name.slice(1) : name;
}

/** The app looks at a post for this long. After that its numbers hardly change. */
export const WATCH_DAYS = 90;
export const PERIODS = [7, 30, 90] as const;
/** Below this many posts in one channel, a difference is most likely chance. */
export const ENOUGH_POSTS = 5;

/** What people did with a post. Views and clicks are apart, because many networks do not share them. */
export const responses = (n: Numbers): number => (n.likes ?? 0) + (n.comments ?? 0) + (n.shares ?? 0) + (n.saves ?? 0);
export const hasResponses = (n: Numbers): boolean => (["likes", "comments", "shares", "saves"] as const).some((m) => n[m] !== undefined);
export const hasNumbers = (n: Numbers): boolean => COMMON.some((m) => n[m] !== undefined);
/** Responses for every 100 views. null when the network does not tell the views. */
export const responseRate = (n: Numbers): number | null => (n.views && hasResponses(n) ? (responses(n) / n.views) * 100 : null);

export interface PostNumbers {
  numbers: Numbers;
  /** null when reading them has not worked yet. */
  at: number | null;
  byHand: boolean;
  /** The network no longer has the post. */
  gone: boolean;
  /** Why something is missing. */
  note: string | null;
}

export interface ResultRow {
  targetId: number;
  postId: number;
  name: string;
  /** The `key` of its channel. */
  channel: string;
  network: string;
  networkName: string;
  accountLabel: string | null;
  sentAt: number;
  /** On the business's clock. */
  sentLocal: string;
  kind: "Text only" | "With a picture" | "With a video";
  /** The first picture or video of it. */
  thumb: { id: number; video: boolean } | null;
  url: string | null;
  /** The app reads the numbers itself. Otherwise the owner can type them in. */
  automatic: boolean;
  result: PostNumbers | null;
  /** Its responses next to what is usual in the same channel: 0.4 means 40% more. null while there is too little to compare. */
  compared: number | null;
}

/** One number over all posts of a channel. */
export interface ChannelMetric {
  key: string;
  name: string;
  help: string;
  unit?: MetricInfo["unit"];
  /** null when it is not known, or when a sum would mean nothing. */
  sum: number | null;
  average: number | null;
  /** How many posts it is known for. */
  posts: number;
  best: { postId: number; name: string; value: number } | null;
}
/** The channel itself, apart from its posts. */
export interface AccountNumbers {
  at: number | null;
  now: { key: string; name: string; help: string; value: number; change: number | null; since: string | null }[];
  /** The last 28 days, as the network counts them, with everything that was not posted by this app. */
  recent: { key: string; name: string; help: string; unit?: MetricInfo["unit"]; value: number }[];
  note: string | null;
}
export interface ChannelResult {
  /** The network and the number of the account, "facebook/3". Without an account, "tiktok/". */
  key: string;
  network: string;
  name: string;
  label: string | null;
  posts: number;
  /** How many of them have numbers. */
  counted: number;
  views: number | null;
  responses: number;
  /** Responses for every 100 views. */
  rate: number | null;
  /** Everything the network tells about a post. */
  metrics: ChannelMetric[];
  /** What the network keeps to itself. */
  silent: string | null;
  account: AccountNumbers | null;
}
export interface WorksGroup {
  title: string;
  /** `change` compares with the usual result of the same channels: 0.4 means 40% more. */
  items: { label: string; posts: number; change: number }[];
}
/** The sums of some posts. null: no network tells it. */
export interface Sums { posts: number; views: number | null; responses: number | null; rate: number | null }
export function sumUp(rows: Pick<ResultRow, "result">[]): Sums {
  const numbers = rows.map((r) => r.result?.numbers ?? {});
  const viewed = numbers.filter((n) => n.views !== undefined), answered = numbers.filter(hasResponses);
  // The rate counts only posts of which both is known. Otherwise likes without views would make it look better.
  const both = viewed.filter(hasResponses), seen = both.reduce((a, n) => a + n.views!, 0);
  return {
    posts: rows.length, views: viewed.length ? viewed.reduce((a, n) => a + n.views!, 0) : null, responses: answered.length ? answered.reduce((a, n) => a + responses(n), 0) : null,
    rate: seen ? (both.reduce((a, n) => a + responses(n), 0) / seen) * 100 : null,
  };
}

/** What the page Metrics needs on top, for its charts. */
export interface MetricsView extends ResultsView {
  /** Today on the business's clock, "2026-12-24". */
  today: string;
  /** The same length of time right before, to compare with. */
  before: Sums;
  /** The same for each channel, by its key. */
  beforeOf: Record<string, Sums>;
  /** On each day the app has asked, oldest first. By the key of the channel. */
  followers: Record<string, { day: string; value: number }[]>;
}
export interface ResultsView {
  days: number;
  posts: number;
  totals: { metric: Metric; sum: number; posts: number }[];
  channels: ChannelResult[];
  /** Always from all 90 days, because more posts make it more certain. */
  works: { ready: boolean; most: number; groups: WorksGroup[] };
  rows: ResultRow[];
  notes: string[];
  lastAt: number | null;
}
