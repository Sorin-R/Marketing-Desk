/**
 * What a post can have on one network only: a cover, tags, who may see it, a poll. The server, the screens and the AI all read this list.
 * A new setting is one entry here, and one line in the connector that sends it.
 */
import { captionsIn } from "./captions.ts";
import { hasShape, type Shape, shape } from "./pictures.ts";
import { localToUtc } from "./time.ts";
import type { Limits, TargetInput } from "./types.ts";

export type OptionValue = string | number | boolean | string[];
export type Options = Record<string, OptionValue>;

/** What the network gets with the text. */
export interface Has {
  kind: "text" | "pictures" | "video";
  count: number;
  seconds: number | null;
  width: number | null;
  height: number | null;
}
interface Seen { mime: string; width?: number | null; height?: number | null; seconds?: number | null }
export function hasOf(media: Seen[]): Has {
  const film = media.find((m) => m.mime.startsWith("video/"));
  const m = film ?? media[0];
  return { kind: film ? "video" : media.length ? "pictures" : "text", count: media.length, seconds: film?.seconds ?? null, width: m?.width ?? null, height: m?.height ?? null };
}

/** The files that one channel gets: its own, else those of the post. */
export const filesFor = <M>(post: { media: M[] }, t: { media?: M[] | null }): M[] => t.media ?? post.media;
/** Every file that some channel of the post gets, each one once. */
export const filesInUse = <M extends { id: number }>(post: { media: M[]; targets: { media?: M[] | null }[] }): M[] =>
  [...new Map((post.targets.length ? post.targets.flatMap((t) => filesFor(post, t)) : post.media).map((m) => [m.id, m])).values()];

export interface OptionField {
  key: string;
  label: string;
  /**
   * given: not asked, it comes with the channel. many: several of the network's own choices. cover: the number of a picture. moment: seconds into the video.
   * paper: the number of a PDF. captions: the words of a subtitle file. time: on the clock of the business, "2026-12-24T09:30". shape: which shape of the video goes out.
   */
  type: "given" | "select" | "many" | "check" | "text" | "long" | "link" | "list" | "cover" | "moment" | "paper" | "captions" | "time" | "shape";
  help?: string;
  /** Counts when neither the post nor the channel says anything. */
  value?: OptionValue;
  options?: { value: string; label: string }[];
  /** Only the network knows the choices. The app asks for them with this word. */
  from?: "boards" | "playlists" | "categories" | "levels";
  placeholder?: string;
  /** The longest text, or the longest entry of a list. */
  max?: number;
  /** The most entries of a list. */
  most?: number;
  /** The channel can have a usual choice, so that nobody has to choose again for every post. */
  usual?: true;
  /** Shown before the approval even when it is the usual choice. */
  tell?: true;
  /** Few people need it, so it waits behind “More settings”. */
  rare?: true;
  /** Depends only on fields further up in the list. */
  when?: (o: Options, has: Has) => boolean;
  /** Tells the AI how to fill it in. Without it, the AI leaves it alone when it writes. */
  ai?: string;
}

const film = (_: Options, h: Has) => h.kind === "video";
const words = (_: Options, h: Has) => h.kind === "text";
const list = (o: Options, key: string) => (Array.isArray(o[key]) ? (o[key] as string[]) : []);
const text = (o: Options, key: string) => (typeof o[key] === "string" ? (o[key] as string).trim() : "");

const named = new Intl.DisplayNames(["en"], { type: "language" });
const LANGUAGES = ["en", "de", "fr", "es", "it", "pt", "nl", "pl", "ro", "cs", "sk", "hu", "bg", "el", "hr", "sr", "sl", "sq", "sv", "da", "no", "fi", "et", "lv", "lt", "uk", "ru", "tr", "ar", "he", "fa", "ur", "hi", "bn", "pa", "id", "ms", "vi", "th", "ja", "ko", "zh-Hans", "zh-Hant"]
  .map((value) => ({ value, label: named.of(value) ?? value })).sort((a, b) => a.label.localeCompare(b.label));
const LANGUAGE = { key: "language", label: "Language", type: "select", options: LANGUAGES, usual: true, ai: "the language of the text, as one of these codes: en, de, fr, es, it, pt, nl, pl, ro, cs, uk, tr, ar, hi, ja, ko, zh-Hans" } as const satisfies OptionField;
const SHAPE = { key: "shape", label: "Shape of the video", type: "shape", when: film } as const satisfies OptionField;
const choice = (key: string, label: string, options: [string, string][], more: Partial<OptionField> = {}): OptionField => ({ key, label, type: "select", options: options.map(([value, l]) => ({ value, label: l })), ...more });
const cover = (when: OptionField["when"], help: string): OptionField[] => [{ key: "cover", label: "Cover", type: "cover", when, help }];
const poll = (max: number, most: number, when: OptionField["when"], help: string): OptionField => ({ key: "poll", label: "Answers of a poll", type: "list", max, most, when, help });
const HOURS: [string, string][] = [["24", "1 day"], ["72", "3 days"], ["168", "7 days"]];
const asks = (o: Options) => list(o, "poll").length > 0;

export const YOUTUBE_CATEGORIES: [string, string][] = [
  ["22", "People and blogs"], ["26", "How-to and style"], ["24", "Entertainment"], ["27", "Education"], ["28", "Science and technology"], ["25", "News and politics"], ["19", "Travel and events"], ["17", "Sports"],
  ["10", "Music"], ["1", "Film and animation"], ["2", "Cars and vehicles"], ["15", "Pets and animals"], ["20", "Gaming"], ["23", "Comedy"], ["29", "Non-profits and activism"],
];
export const TIKTOK_LEVELS: Record<string, string> = { PUBLIC_TO_EVERYONE: "Everyone", MUTUAL_FOLLOW_FRIENDS: "Friends: people you follow who follow you back", FOLLOWER_OF_CREATOR: "Your followers", SELF_ONLY: "Only you" };

const direct = (o: Options) => o.how === "direct";
const feed = (o: Options, h: Has) => o.as !== "story" && h.kind === "video";
/** One press more, and the same picture or video is a story too. */
const TOO: OptionField = { key: "story", label: "Also show it as a story, for 24 hours", type: "check", usual: true, tell: true, when: (o, h) => o.as !== "story" && h.kind !== "text", help: "Of several files, the first one. A story has no text." };
const VISIBLE: [string, string][] = [["public", "Everyone"], ["unlisted", "Everyone, but not in public lists"], ["private", "Only your followers"]];
const linkedin = (person: boolean): OptionField[] => [
  ...(person ? [choice("visibility", "Who can see it", [["PUBLIC", "Everyone"], ["CONNECTIONS", "Only your connections"]], { value: "PUBLIC", usual: true, tell: true })] : []),
  { key: "reshare", label: "People may share it further", type: "check", value: true, usual: true, rare: true },
  { key: "paper", label: "A PDF instead of pictures", type: "paper", help: "LinkedIn shows its pages like a small book. Up to 50 MB and 300 pages. Pictures of this post do not go to LinkedIn then." },
  { key: "title", label: "Title of the video or PDF", type: "text", max: 200, when: (o, h) => !!o.paper || h.kind === "video", ai: "a short title for the video, at most 70 characters" },
  { ...SHAPE, when: (o, h) => !o.paper && h.kind === "video" },
  ...cover((o, h) => !o.paper && h.kind === "video", "The picture that people see before they press play."),
  { key: "captions", label: "Subtitles", type: "captions", when: (o, h) => !o.paper && h.kind === "video", help: "A file that ends in .srt or .vtt. LinkedIn takes only English subtitles." },
  poll(30, 4, (o, h) => !o.paper && h.kind === "text", "Two to four answers, each up to 30 characters. The text of the post stands above the poll."),
  { key: "question", label: "Question of the poll", type: "text", max: 140, when: asks },
  choice("pollDays", "How long people can vote", [["ONE_DAY", "1 day"], ["THREE_DAYS", "3 days"], ["SEVEN_DAYS", "7 days"], ["FOURTEEN_DAYS", "14 days"]], { value: "SEVEN_DAYS", when: asks }),
];

export const OPTIONS: Record<string, OptionField[]> = {
  youtube: [
    choice("privacy", "Who can see it", [["public", "Everyone"], ["unlisted", "Only people who have the link"], ["private", "Only you"], ["planned", "Only you at first, and everyone from a time that you choose"]], { value: "public", usual: true, tell: true }),
    { key: "publishAt", label: "Public from", type: "time", when: (o) => o.privacy === "planned", help: "The video goes to YouTube as soon as the post is due. YouTube then makes it public by itself, also when your computer is off." },
    ...cover(film, "The picture in lists and in the search. YouTube allows covers of your own when the phone number of the channel is confirmed."),
    SHAPE,
    { key: "tags", label: "Tags", type: "list", max: 100, most: 40, help: "Words that people search for. Together up to 500 characters.", ai: "5 to 12 words or short phrases that people type into the search, without #, separated by commas" },
    choice("category", "Category", YOUTUBE_CATEGORIES, { value: "22", usual: true }),
    LANGUAGE,
    { key: "captions", label: "Subtitles", type: "captions", help: "A file that ends in .srt or .vtt. They also help YouTube to understand what the video is about." },
    { key: "playlist", label: "Playlist", type: "select", from: "playlists", usual: true },
    choice("kids", "Made for children", [["no", "No"], ["yes", "Yes. Then there are no comments"]], { value: "no", usual: true, rare: true }),
    { key: "paid", label: "Somebody paid for it, or gave something for it", type: "check", help: "YouTube then shows a note about paid promotion." },
    { key: "notify", label: "Tell the subscribers about it", type: "check", value: true, usual: true, rare: true },
    { key: "embed", label: "Other websites may show the video", type: "check", value: true, usual: true, rare: true },
    choice("license", "Rights", [["youtube", "Normal YouTube licence"], ["creativeCommon", "Others may use it again and name you (Creative Commons)"]], { value: "youtube", usual: true, rare: true }),
  ],
  instagram: [
    choice("as", "Where it appears", [["post", "In the feed. A video becomes a reel"], ["story", "Only as a story, for 24 hours"]], { value: "post", tell: true, when: (_, h) => h.kind !== "text" }),
    TOO,
    ...cover(feed, "The picture of the reel on your profile."),
    SHAPE,
    { key: "feed", label: "Show the reel in the feed too", type: "check", value: true, usual: true, when: feed },
    { key: "partners", label: "Publish together with", type: "list", max: 30, most: 3, placeholder: "@name", when: (o) => o.as !== "story", help: "Up to 3 Instagram names. The post also appears on their profile when they say yes." },
    { key: "people", label: "People and shops to tag", type: "list", max: 30, most: 20, placeholder: "@name", help: "Instagram names of open profiles. In pictures, the names stand along the lower edge." },
    { key: "place", label: "Show the place of my business", type: "check", usual: true, when: (o) => o.as !== "story", help: "Works when your Facebook Page has an address." },
    { key: "audio", label: "Name of the sound", type: "text", max: 60, rare: true, when: feed, help: "For a video with your own sound. Others can find it by this name." },
    choice("trial", "Try it out first", [["", "No, show it to everybody"], ["MANUAL", "Only to people who do not follow me. I decide later"], ["SS_PERFORMANCE", "Only to people who do not follow me, and to everybody if it does well"]], { rare: true, when: feed, help: "Not every account has this." }),
    { key: "paid", label: "Somebody paid for it, or gave something for it", type: "check", when: (o) => o.as !== "story", help: "Instagram then shows “Paid partnership”." },
  ],
  facebook: [
    choice("as", "Where it appears", [["post", "As a normal post"], ["reel", "As a reel"], ["story", "Only as a story, for 24 hours"]], { value: "post", tell: true, when: (_, h) => h.kind !== "text" }),
    TOO,
    { key: "title", label: "Title of the video", type: "text", max: 100, when: feed, ai: "a short title for the video, at most 60 characters" },
    ...cover(feed, "The picture that people see before the video plays."),
    SHAPE,
    { key: "partners", label: "Pages to publish together with", type: "list", max: 20, most: 10, placeholder: "100064123456789", when: (o) => o.as === "reel", help: "The numbers of other Facebook Pages. They get an invitation." },
    { key: "place", label: "Show the place of my business", type: "check", usual: true, when: (o) => o.as === "reel", help: "Works when your Page has an address." },
  ],
  threads: [
    { key: "topic", label: "Topic", type: "text", max: 50, help: "One topic, without #. People who follow it can find the post.", ai: "one topic that many people follow, such as Small business, at most 50 characters, without #, full stops and &" },
    choice("replies", "Who may answer", [["everyone", "Everyone"], ["accounts_you_follow", "People you follow"], ["followers_only", "Your followers"], ["mentioned_only", "Only people who are named in the text"]], { value: "everyone", usual: true }),
    { key: "check", label: "I want to look at answers before others see them", type: "check", usual: true, rare: true },
    poll(25, 4, words, "Two to four answers, each up to 25 characters. The question is the text of the post."),
    SHAPE,
    { key: "hidden", label: "Blur it until somebody taps on it", type: "check", rare: true, when: (_, h) => h.kind !== "text" },
  ],
  linkedin: linkedin(true),
  "linkedin-page": linkedin(false),
  tiktok: [
    { key: "how", label: "", type: "given" },
    { key: "privacy", label: "Who can see it", type: "select", from: "levels", options: Object.entries(TIKTOK_LEVELS).map(([value, label]) => ({ value, label })), usual: true, tell: true, when: direct },
    { key: "coverAt", label: "Cover", type: "moment", when: direct, help: "TikTok takes a moment of the video as the cover. It takes no picture of your own from an app." },
    SHAPE,
    { key: "comments", label: "People may comment", type: "check", usual: true, when: direct },
    { key: "duet", label: "People may make a Duet with the video", type: "check", usual: true, when: direct },
    { key: "stitch", label: "People may use parts of it (Stitch)", type: "check", usual: true, when: direct },
    choice("advert", "Does it advertise something?", [["own", "Yes, my own business"], ["partner", "Yes, somebody else's business"], ["none", "No"]], { usual: true, tell: true, when: direct }),
  ],
  pinterest: [
    { key: "board", label: "Board", type: "select", from: "boards", usual: true, tell: true },
    { key: "link", label: "Where a tap on the pin leads", type: "link", max: 2048, placeholder: "https://", help: "Without it, the app takes the first link in the text." },
    ...cover(film, "The picture of the pin until the video plays. Pinterest needs one, so without yours it takes the first second of the video."),
    SHAPE,
  ],
  x: [
    choice("replies", "Who may answer", [["everyone", "Everyone"], ["following", "People you follow"], ["mentionedUsers", "Only people who are named in the text"], ["verified", "Verified accounts"], ["subscribers", "Your subscribers"]], { value: "everyone", usual: true }),
    poll(25, 4, words, "Two to four answers, each up to 25 characters. The question is the text of the post."),
    choice("pollHours", "How long people can vote", HOURS, { value: "24", when: asks }),
    SHAPE,
    { key: "paid", label: "Somebody paid for it, or gave something for it", type: "check", help: "X then shows a note about it." },
  ],
  "google-business": [
    choice("as", "Kind of post", [["STANDARD", "News"], ["EVENT", "An event, with a date"], ["OFFER", "An offer, with a date"]], { value: "STANDARD", tell: true }),
    { key: "title", label: "Title of the event or offer", type: "text", max: 58, when: (o) => o.as !== "STANDARD" },
    { key: "from", label: "Begins", type: "time", when: (o) => o.as !== "STANDARD" },
    { key: "to", label: "Ends", type: "time", when: (o) => o.as !== "STANDARD" },
    { key: "coupon", label: "Voucher code", type: "text", max: 58, when: (o) => o.as === "OFFER" },
    { key: "redeem", label: "Where to use it on the internet", type: "link", max: 1000, placeholder: "https://", when: (o) => o.as === "OFFER" },
    { key: "terms", label: "Conditions", type: "long", max: 5000, when: (o) => o.as === "OFFER" },
    choice("button", "Button", [["LEARN_MORE", "Learn more"], ["BOOK", "Book"], ["ORDER", "Order online"], ["SHOP", "Buy"], ["SIGN_UP", "Sign up"], ["CALL", "Call now"], ["none", "No button"]], { value: "LEARN_MORE", usual: true, when: (o) => o.as !== "OFFER", help: "“Call now” rings the phone number of your business profile." }),
    { key: "link", label: "Where the button leads", type: "link", max: 2000, placeholder: "https://", when: (o) => o.as !== "OFFER" && !["CALL", "none"].includes(String(o.button)), help: "Without it, the app takes the first link in the text. When there is none, the post has no button." },
  ],
  mastodon: [
    choice("visibility", "Who can see it", VISIBLE, { value: "public", usual: true, tell: true }),
    { key: "warning", label: "Words in front of it", type: "text", max: 200, rare: true, help: "People see only these words first, and press to read the rest." },
    { key: "hidden", label: "Blur the pictures until somebody taps on them", type: "check", rare: true, when: (_, h) => h.kind !== "text" },
    LANGUAGE,
    poll(50, 4, words, "Two to four answers, each up to 50 characters. The question is the text of the post."),
    choice("pollHours", "How long people can vote", HOURS, { value: "24", when: asks }),
    { key: "pollMany", label: "People may choose several answers", type: "check", when: asks },
    ...cover((_, h) => h.kind === "video" && h.count === 1, "The picture that people see before the video plays."),
    SHAPE,
  ],
  pixelfed: [
    choice("visibility", "Who can see it", VISIBLE, { value: "public", usual: true, tell: true }),
    { key: "warning", label: "Words in front of it", type: "text", max: 140, help: "People see only these words first, and press to see the picture." },
  ],
  bluesky: [
    choice("replies", "Who may answer", [["everyone", "Everyone"], ["following", "People you follow"], ["followers", "Your followers"], ["mentioned", "Only people who are named in the text"], ["nobody", "Nobody"]], { value: "everyone", usual: true }),
    LANGUAGE,
    SHAPE,
  ],
  telegram: [
    { key: "quiet", label: "Send it without a sound", type: "check", usual: true, help: "Good for the evening. People see the message, but their phone stays quiet." },
    { key: "protect", label: "People cannot forward or save it", type: "check", usual: true, rare: true },
    { key: "above", label: "Show the text above the picture or video", type: "check", usual: true, rare: true, when: (_, h) => h.count === 1 },
    { key: "hidden", label: "Blur it until somebody taps on it", type: "check", rare: true, when: (_, h) => h.count === 1 },
    poll(100, 10, words, "Two to ten answers. The question is the text of the post, up to 300 characters."),
    { key: "pollMany", label: "People may choose several answers", type: "check", when: asks },
    { key: "button", label: "Words on a button under the post", type: "text", max: 40, placeholder: "Book now", when: (_, h) => h.count < 2 },
    { key: "link", label: "Where the button leads", type: "link", max: 1000, placeholder: "https://", when: (o, h) => h.count < 2 && !!text(o, "button") },
    ...cover((_, h) => h.kind === "video" && h.count === 1, "The picture that people see before the video plays."),
    SHAPE,
  ],
  discord: [{ key: "quiet", label: "Send it without a sound", type: "check", usual: true }],
  wordpress: [
    { key: "excerpt", label: "Short summary", type: "long", max: 1000, help: "Shown in lists of articles, and often by search engines.", ai: "a summary of the article in one or two sentences, 120 to 155 characters" },
    { key: "slug", label: "End of the address", type: "text", max: 120, placeholder: "winter-soups", help: "Short words with hyphens between them.", ai: "the end of the web address of the article: three to six lower-case words of its title without accents, with hyphens between them" },
    { key: "categories", label: "Categories", type: "many", from: "categories", most: 20, usual: true },
    { key: "tags", label: "Tags", type: "list", max: 60, most: 20, help: "The app creates those that your website does not have yet.", ai: "3 to 6 topics of the article, separated by commas" },
    ...cover((_, h) => h.count > 0 || h.kind === "text", "The main picture of the article. Without it, the app takes the first picture of the post."),
    { key: "comments", label: "People may comment", type: "check", value: true, usual: true, rare: true },
    { key: "sticky", label: "Keep it at the top of the page", type: "check", rare: true },
  ],
  email: [{ key: "preview", label: "Line next to the subject", type: "text", max: 150, help: "Many inboxes show it after the subject.", ai: "one line that inboxes show after the subject: at most 90 characters, and it says something that the subject does not" }],
};

const empty = (v: OptionValue | undefined) => v === undefined || v === "" || (Array.isArray(v) && !v.length);

/** All settings of a post on one network: those of the post itself, then the usual ones of the channel, then the standard. What does not fit this kind of post is left out. */
export function settleOptions(network: string, usual: Options | null | undefined, own: Options | null | undefined, has: Has): Options {
  const out: Options = {};
  for (const f of OPTIONS[network] ?? []) {
    if (f.when && !f.when(out, has)) continue;
    const often = f.usual || f.type === "given" ? usual?.[f.key] : undefined;
    const v = own?.[f.key] ?? often ?? f.value;
    // An empty choice of the owner counts too, when the channel would say something else.
    if (v === undefined || (empty(v) && empty(often))) continue;
    out[f.key] = v;
    const name = `${f.key}Name`;
    const label = own?.[f.key] === undefined ? usual?.[name] : own[name];
    if (f.from && label) out[name] = label;
  }
  return out;
}
/** The settings that a person can choose for this post. */
export const fieldsFor = (network: string, settled: Options, has: Has): OptionField[] => (OPTIONS[network] ?? []).filter((f) => f.type !== "given" && (!f.when || f.when(settled, has)));

export class OptionProblem extends Error {}
/** Keeps only what the network knows, in the right form. Everything that comes from a screen or from the AI goes through this. */
export function cleanOptions(network: string, raw: Record<string, unknown> | null | undefined): Options | null {
  const out: Options = {};
  for (const f of OPTIONS[network] ?? []) {
    const v = raw?.[f.key];
    if (v === undefined || v === null || f.type === "given") continue;
    const bad = (why: string): never => { throw new OptionProblem(`${f.label}: ${why}`); };
    if (f.type === "check") out[f.key] = v === true || v === "true" || v === "yes";
    else if (f.type === "cover" || f.type === "paper" || f.type === "moment") {
      const n = Number(v);
      if (!Number.isFinite(n) || n < 0 || (f.type !== "moment" && !Number.isInteger(n))) bad("this choice cannot be used.");
      out[f.key] = f.type === "moment" ? Math.round(n * 1000) / 1000 : n;
    } else if (f.type === "list" || f.type === "many") {
      const items = (Array.isArray(v) ? v.map(String) : String(v).split(",")).map((x) => x.replace(/\s+/g, " ").trim()).filter(Boolean);
      const tidy = [...new Set(f.key === "tags" ? items.map((x) => x.replace(/^#+/, "").trim()).filter(Boolean) : f.placeholder === "@name" ? items.map((x) => x.replace(/^@+/, "")) : items)];
      if (f.most && tidy.length > f.most) bad(`at most ${f.most}.`);
      const long = f.max ? tidy.find((x) => x.length > f.max!) : undefined;
      if (long) bad(`“${long.length > 30 ? `${long.slice(0, 30)}…` : long}” is too long. At most ${f.max} characters.`);
      out[f.key] = tidy;
    } else {
      const s = f.type === "captions" || f.type === "long" ? String(v).trim() : String(v).replace(/\s+/g, " ").trim();
      if (f.type === "captions" ? s.length > 400_000 : f.max && s.length > f.max) bad(`at most ${f.type === "captions" ? 400_000 : f.max} characters.`);
      if (s && f.type === "link" && !/^https?:\/\/[^\s<>"]+$/i.test(s)) bad("the address should start with https://");
      if (s && f.type === "time" && !/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(s)) bad("choose a day and a time.");
      if (s && f.type === "select" && f.options && !f.options.some((o) => o.value === s)) bad("choose again.");
      if (s && f.type === "shape" && !["story", "square", "wide", "portrait", "tall", "same"].includes(s)) bad("choose again.");
      out[f.key] = s;
    }
    const name = raw?.[`${f.key}Name`];
    if (f.from && typeof name === "string" && !empty(out[f.key])) out[`${f.key}Name`] = name.slice(0, 300);
  }
  return Object.keys(out).length ? out : null;
}

/** The limits of an account change with the settings of a post: a story is one picture of any shape, and a poll has none. */
export function limitsWith(network: string, limits: Limits, o: Options): Limits {
  // A story has no text, so a long one is no reason to stop.
  if ((network === "instagram" || network === "facebook") && o.as === "story") return { ...limits, media: 1, ratio: undefined, text: 100_000, hashtags: undefined };
  if (network === "telegram" && asks(o)) return { ...limits, text: 300 };
  return limits;
}

const minutes = (s: number) => (s < 120 ? `${s} seconds` : `${s / 60} minutes`);
/** How long a video may be, in seconds, from the networks' own pages. */
function lengthOf(network: string, o: Options): { what: string; from: number; to: number } | null {
  switch (network) {
    case "facebook": return o.as === "reel" ? { what: "a reel", from: 3, to: 90 } : o.as === "story" ? { what: "a video in a story", from: 3, to: 60 } : null;
    case "instagram": return o.as === "story" ? { what: "a video in a story", from: 3, to: 60 } : { what: "a reel", from: 3, to: 900 };
    case "threads": return { what: "a video", from: 1, to: 300 };
    case "tiktok": return { what: "a video", from: 1, to: 600 };
    case "bluesky": return { what: "a video", from: 1, to: 180 };
    case "linkedin": case "linkedin-page": return { what: "a video", from: 3, to: 1800 };
    case "pinterest": return { what: "a video", from: 4, to: 900 };
    default: return null;
  }
}

/** Something that makes a post better but stops nobody, or something wrong that one press puts right. */
export interface Hint {
  say: string;
  fix?: { do: "cover" | "shape" | "fit" | "post" | "ai"; label: string; shape?: Shape };
}
export interface Look {
  problems: string[];
  hints: Hint[];
}

const FILL: Hint["fix"] = { do: "ai", label: "Let the AI fill it in" };

/** What the network would refuse because of these settings, and what would look better. */
export function lookAt(name: string, network: string, o: Options, has: Has, post: { title: string; text: string }, clock: { now: number; timezone: string }): Look {
  const problems: string[] = [];
  const hints: Hint[] = [];
  const wrong = (say: string, fix?: Hint["fix"]) => { problems.push(`${name}: ${say}`); if (fix) hints.push({ say, fix }); };
  const at = (key: string): number | null => { try { return text(o, key) ? localToUtc(text(o, key), clock.timezone) : null; } catch { return null; } };

  const words = !!post.text.trim();
  const length = has.kind === "video" && !o.paper ? lengthOf(network, o) : null;
  if (length && has.seconds !== null) {
    // Files are often a few hundredths longer than people think.
    if (has.seconds > length.to + 0.5) wrong(`${length.what} may be ${minutes(length.to)} long. Yours has ${Math.round(has.seconds)} seconds.`, network === "facebook" ? { do: "post", label: "Post it as a normal video" } : network === "instagram" && o.as === "story" ? { do: "post", label: "Post it as a reel" } : undefined);
    if (has.seconds < length.from - 0.2) wrong(`${length.what} needs at least ${length.from} seconds. Yours has ${Math.round(has.seconds * 10) / 10}.`);
  }
  if (o.story === true && has.kind === "video" && (has.seconds ?? 0) > 60.5) wrong(`a video in a story may be 60 seconds long. Yours has ${Math.round(has.seconds!)} seconds. Switch off “Also show it as a story”, or take a shorter video.`);
  if (o.as === "story") hints.push({ say: `A story shows only the picture or the video, without the text.${network === "instagram" ? " Stickers with links, polls or questions can be added only in the Instagram app." : ""}` });
  const ratio = has.width && has.height ? has.width / has.height : null;
  const upright = ratio !== null && ratio < 0.6;
  if (network === "facebook" && o.as === "reel" && ratio !== null && Math.abs(ratio / (9 / 16) - 1) > 0.03) wrong("a reel must be upright, 9:16.", { do: "shape", label: "Make it upright", shape: "story" });
  else if (o.as === "story" && ratio !== null && ratio > 0.6) hints.push({ say: `Stories fill the whole phone. This ${has.kind === "video" ? "video" : "picture"} would leave empty edges.`, fix: { do: "shape", label: "Make it upright", shape: "story" } });
  else if (has.kind === "video" && ["tiktok", "instagram"].includes(network) && ratio !== null && !upright) hints.push({ say: `${name} shows upright videos best.`, fix: { do: "shape", label: "Make it upright", shape: "story" } });
  const wish = has.kind === "video" ? (text(o, "shape") as Shape | "same" | "") : "";
  if (wish && wish !== "same" && has.width && !hasShape(has, wish)) hints.push({ say: `This video has no ${shape(wish).ratio} version yet, so it goes out as it is.`, fix: { do: "shape", label: "Make it now", shape: wish } });
  if (has.kind === "video" && fieldsFor(network, o, has).some((f) => f.type === "cover") && !o.cover && network !== "wordpress") hints.push({ say: "No cover yet. The network takes some moment of the video.", fix: { do: "cover", label: "Choose a cover" } });
  if (network === "tiktok" && direct(o) && o.coverAt === undefined) hints.push({ say: "No cover yet. TikTok takes the first moment of the video.", fix: { do: "cover", label: "Choose a cover" } });

  if (text(o, "captions") && !captionsIn(text(o, "captions")).length) wrong("the file with the subtitles has no times in it. Choose a file that ends in .srt or .vtt.");
  if (asks(o)) {
    if (list(o, "poll").length < 2) wrong("a poll needs at least two answers.");
    if (!post.text.trim() && network !== "linkedin" && network !== "linkedin-page") wrong("the question of the poll is missing. Write it as the text of the post.");
  }
  switch (network) {
    case "youtube": {
      // YouTube counts the commas too, and two more signs for a tag with a space in it.
      const n = list(o, "tags").reduce((sum, t) => sum + t.length + (t.includes(" ") ? 2 : 0) + 1, -1);
      if (n > 500) wrong(`the tags are ${n - 500} characters too long together.`);
      if (list(o, "tags").some((t) => /[<>]/.test(t))) wrong("tags cannot have the signs < and >.");
      if (o.privacy === "planned") {
        const t = at("publishAt");
        if (t === null) wrong("choose the time from which everyone can see the video.");
        else if (t < clock.now + 15 * 60_000) wrong("the time from which everyone can see the video has to be at least 15 minutes from now.");
      }
      if (words && !list(o, "tags").length) hints.push({ say: "No tags yet.", fix: FILL });
      if (text(o, "captions") && !text(o, "language")) wrong("choose the language of the video, because YouTube wants to know it for the subtitles.");
      break;
    }
    case "threads":
      if (/[.&]/.test(text(o, "topic"))) wrong("a topic cannot have a full stop or the sign &.");
      break;
    case "facebook":
      if (list(o, "partners").some((p) => !/^\d{5,20}$/.test(p))) wrong("Pages to publish together with are given by their numbers.");
      break;
    case "instagram":
      if ([...list(o, "partners"), ...list(o, "people")].some((p) => !/^[\w.]{1,30}$/.test(p))) wrong("an Instagram name has only letters, numbers, dots and underscores.");
      break;
    case "linkedin": case "linkedin-page":
      if (asks(o) && !text(o, "question")) wrong("write the question of the poll.");
      if (o.paper && !text(o, "title")) wrong("the PDF needs a title.");
      break;
    case "tiktok":
      if (direct(o) && !text(o, "privacy")) wrong("choose who can see the video.");
      if (direct(o) && o.advert === "partner" && o.privacy === "SELF_ONLY") wrong("a paid partnership cannot be seen only by you.");
      break;
    case "google-business": {
      if (o.as === "STANDARD" || o.as === undefined) {
        if (!["LEARN_MORE", "none", "CALL", undefined].includes(o.button as string | undefined) && !text(o, "link") && !/https?:\/\//.test(post.text)) wrong("the button needs an address.");
        break;
      }
      const what = o.as === "OFFER" ? "offer" : "event";
      if (!text(o, "title")) wrong(`the ${what} needs a title.`);
      const from = at("from"), to = at("to");
      if (from === null || to === null) wrong(`choose when the ${what} begins and ends.`);
      else if (to <= from) wrong(`the ${what} ends before it begins.`);
      else if (to < clock.now) wrong(`the ${what} is over already.`);
      break;
    }
    case "telegram":
      if (text(o, "button") && !text(o, "link")) wrong("the button needs an address.");
      break;
    case "email":
      if (words && !text(o, "preview")) hints.push({ say: "The line next to the subject is empty.", fix: FILL });
      break;
    case "wordpress":
      if (words && !text(o, "excerpt")) hints.push({ say: "No summary yet.", fix: FILL });
      if (text(o, "slug") && !/^[\p{Ll}\p{Lo}\p{N}]+(?:-[\p{Ll}\p{Lo}\p{N}]+)*$/u.test(text(o, "slug"))) wrong("the end of the address may have only lower-case letters, numbers and hyphens.");
      break;
  }
  return { problems, hints };
}

export interface Line { label: string; value: string }
/** The settings in words, for the last look before the approval. What is as usual everywhere is left out. */
export function describeOptions(network: string, o: Options, has: Has, showTime: (local: string) => string = (t) => t.replace("T", " ")): Line[] {
  const out: Line[] = [];
  for (const f of fieldsFor(network, o, has)) {
    const v = o[f.key];
    if (v === undefined || f.type === "cover" || f.type === "shape" || (empty(v) && !f.tell)) continue;
    const standard = f.type === "check" ? (f.value ?? false) : f.value;
    if (!f.tell && JSON.stringify(v) === JSON.stringify(standard)) continue;
    const name = o[`${f.key}Name`];
    const value = f.type === "check" ? (v ? "Yes" : "No") : f.type === "captions" ? "Yes" : f.type === "paper" ? "Yes" : f.type === "moment" ? `at ${Number(v).toFixed(1)} seconds` : f.type === "time" ? showTime(String(v))
      : typeof name === "string" ? name : Array.isArray(v) ? v.map((x) => (f.placeholder === "@name" ? `@${x}` : x)).join(", ") : (f.options?.find((x) => x.value === v)?.label ?? String(v));
    out.push({ label: f.label, value: value || "–" });
  }
  return out;
}

/** What the owner or the AI typed into the settings. People will read it, so it is checked like the text. */
export const wordsInOptions = (network: string, o: Options, has: Has): string =>
  fieldsFor(network, o, has).flatMap((f) => {
    const v = o[f.key];
    return ["text", "long", "list"].includes(f.type) && f.key !== "slug" && f.placeholder !== "@name" && !empty(v) ? [`${f.label}: ${Array.isArray(v) ? v.join(", ") : v}`] : [];
  }).join("\n");

/** Settings that the AI may fill in while it writes, with a hint for each. */
export const aiFields = (network: string, has: Has): OptionField[] => {
  const settled = settleOptions(network, null, null, has);
  return (OPTIONS[network] ?? []).filter((f) => f.ai && (!f.when || f.when(settled, has)));
};
/** For the chat: every setting in a few words. Files, covers and the network's own lists are for the screen. */
export const optionsInWords = (network: string): Record<string, string> =>
  Object.fromEntries((OPTIONS[network] ?? []).filter((f) => !["given", "cover", "paper", "captions", "moment", "shape", "many"].includes(f.type) && !(f.from && !f.options)).map((f) => [
    f.key, `${f.label}. ${f.options && f.key !== "language" ? `One of: ${f.options.map((x) => `${x.value || "empty"} (${x.label})`).join(", ")}` : f.type === "check" ? "true or false" : f.type === "list" ? `Separated by commas, at most ${f.most}` : f.type === "time" ? "Like 2026-12-24T09:30" : f.ai ?? (f.max ? `At most ${f.max} characters` : "")}`.trim(),
  ]));
/** Settings that the owner asked for in the chat. An empty value brings the usual one back. What cannot be used is told to the AI. */
export function applyWords(network: string, own: Options | null | undefined, list: { name: string; value: string }[]): { options: Options | null; wrong: string[] } {
  const out: Options = { ...own };
  const known = optionsInWords(network);
  const wrong: string[] = [];
  for (const { name, value } of list) {
    if (!(name in known)) { wrong.push(`${name}: ${network} has no such setting here`); continue; }
    delete out[name];
    if (!value.trim()) continue;
    try {
      Object.assign(out, cleanOptions(network, { [name]: value }));
    } catch (e) {
      if (!(e instanceof OptionProblem)) throw e;
      wrong.push(`${name}: ${e.message}`);
    }
  }
  return { options: Object.keys(out).length ? out : null, wrong };
}
/** What the AI wrote for one network. title and options are null where the network has none, or where the post says enough. */
export interface Version { network: string; text: string; title: string | null; options: Options | null }
/** Puts new texts of the AI into the channels of a post. Settings that the AI does not write stay as they are. */
export const takeOver = <T extends TargetInput>(targets: T[], versions: Version[]): T[] => targets.map((t) => {
  const v = versions.find((x) => x.network === t.network);
  // Whoever publishes by hand gets only a text from the AI.
  if (t.accountId == null) return { ...t, text: v?.text ?? null };
  return { ...t, text: v?.text ?? null, title: v?.title ?? null, options: v?.options ? { ...t.options, ...v.options } : t.options };
});
/** Which settings the AI could still fill in. */
export const unfilled = (network: string, settled: Options, has: Has): string[] => aiFields(network, has).filter((f) => empty(settled[f.key])).map((f) => f.key);
/** Only the empty places. Nothing that somebody typed is lost. */
export function filledIn(usual: Options, own: Options | null | undefined, ai: Options | null): Options | null {
  const now = { ...usual, ...own };
  const next = { ...own, ...Object.fromEntries(Object.entries(ai ?? {}).filter(([key]) => empty(now[key]))) };
  return Object.keys(next).length ? next : null;
}

/** What the AI wrote, taken over where it can be used. The owner sees everything before it goes out. */
export function fromAi(network: string, list: { name: string; value: string }[]): Options | null {
  const out: Options = {};
  for (const { name, value } of list) {
    if (!OPTIONS[network]?.some((f) => f.key === name) || !value.trim()) continue;
    try {
      Object.assign(out, cleanOptions(network, { [name]: value }));
    } catch (e) {
      if (!(e instanceof OptionProblem)) throw e;
    }
  }
  return Object.keys(out).length ? out : null;
}
