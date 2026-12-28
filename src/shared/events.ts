import { type Moved, type Price, showPrice } from "./prices.ts";

/** What competitors do, as single events with a proof. Shared by the server and the web interface. */

export const EVENT_KINDS = {
  price: "Changed prices",
  product: "New products, and products that are gone",
  offer: "New offers",
  page: "New pages, such as a new service, town or job",
  post: "Posts that do far better than usual",
  silence: "Channels that go silent",
  followers: "Many new or lost followers",
  profile: "Changed profile texts and links",
  ad: "New ads, and ads that run for a long time",
  talk: "When people talk about them much more than usual",
  words: "Other changed words on their pages",
  found: "Something that the owner saw and added",
} as const;
export type EventKind = keyof typeof EVENT_KINDS;
/** What the app finds by itself. The owner can choose among these. */
export const KINDS = (Object.keys(EVENT_KINDS) as EventKind[]).filter((k) => k !== "found");

export const PAGE_KINDS = { service: "service", town: "town", product: "product", job: "job", news: "article", other: "page" } as const;
export type PageKind = keyof typeof PAGE_KINDS;

/** 3: very important. 2: worth knowing. 1: seen, and only shown when the owner wants to see everything. 0: the AI found nothing in it. */
export type Weight = 0 | 1 | 2 | 3;
/** new: nobody decided yet. used: a post was made of it. planned: the next weekly plan gets it. ignored: the owner does not care. */
export type EventState = "new" | "used" | "planned" | "ignored";

/** Points in the brief. More than that nobody reads. */
export const MOST_POINTS = 8;
/** After so many times "Not important" for the same thing, the app stops putting it in front. */
export const ENOUGH_NO = 3;

export interface EventView {
  id: number; competitorId: number; competitor: string; kind: EventKind; at: number;
  title: string; before: string; after: string; url: string | null;
  weight: Weight; why: string; move: string;
  /** The AI has looked at it. */
  judged: boolean;
  state: EventState;
  /** It comes from something that the owner added. */
  find: number | null;
}

/** How the app tells the owner on the phone. */
export type PhoneTell = "off" | "weekly" | "now";
export interface WatchSettings {
  /** What the owner does not want to hear about. */
  quiet: EventKind[];
  /** In own words. Only an AI can follow that. */
  wish: string;
  /** Let the AI look at new events once a day. */
  ai: boolean;
  /** Dollars in one month, for everything the app does here by itself. */
  limit: number;
  phone: PhoneTell;
}
export const WATCH_START: WatchSettings = { quiet: [], wish: "", ai: false, limit: 2, phone: "off" };

/** What the app learned from "Not important". The owner can take it back. */
export interface Learned { competitorId: number | null; competitor: string | null; kind: EventKind; times: number }

export interface WatchView extends WatchSettings {
  /** The points of the brief, the most important first. */
  points: EventView[];
  /** Everything else of the last weeks. */
  rest: EventView[];
  /** So many are in the next weekly plan. */
  planned: number;
  learned: Learned[];
  /** This month, in dollars, and whether something was paid whose price the app does not know. */
  spent: { dollars: number; unknown: boolean };
  /** The AI looked last. */
  judgedAt: number | null;
  /** So many events wait for the AI. */
  waiting: number;
  problem: string | null;
  /** An AI model is connected. */
  hasAi: boolean;
  /** Telegram is connected. */
  hasPhone: boolean;
}

/** One product of a competitor, with the own one beside it. */
export interface PriceView {
  placeId: number; key: string; competitorId: number; competitor: string; name: string; url: string; line: string;
  amount: number; currency: string; unit: string; least: boolean; was: number | null;
  since: number;
  /** It was there already when the app looked for the first time. */
  first: boolean;
  /** Earlier prices, the newest first. */
  earlier: { amount: number; currency: string; since: number; first: boolean; until: number }[];
  /** null: no own product fits. `chosen`: by the owner. */
  own: { name: string; price: string; /** How much higher theirs is: 0.1 is ten percent. null: it cannot be compared. */ gap: number | null } | null;
  chosen: boolean;
  /** It stood in something that the owner added, and not on a page. */
  find: number | null;
}
export interface OfferView { id: number; competitorId: number; competitor: string; url: string; find: number | null; text: string; starts: string | null; ends: string | null; since: number; first: boolean; until: number | null }
/** A page whose prices the app cannot tell apart by itself. */
export interface MixedPage { placeId: number; competitorId: number; competitor: string; url: string; /** The AI reads it already. */ ai: boolean }
export interface PageCheck { placeId: number; competitorId: number; competitor: string; url: string; prices: number; readAt: number | null; note: string | null }
export interface MarketView {
  prices: PriceView[]; offers: OfferView[]; pages: EventView[]; mixed: MixedPage[];
  /** Every page that is read, and what was found on it. */
  read: PageCheck[];
  /** Own products from the business profile that have a price. */
  own: { name: string; price: string }[];
  hasAi: boolean; today: string;
}

/** A price that moved, in numbers. */
export const change = (m: Moved<Pick<Price, "amount" | "currency">, Pick<Price, "amount" | "currency">>): number | null => (m.before.currency === m.after.currency && m.before.amount > 0 ? m.after.amount / m.before.amount - 1 : null);
export const percent = (part: number): string => { const n = Math.abs(part * 100); return `${n < 10 && n % 1 >= 0.05 ? n.toFixed(1).replace(/\.0$/, "") : Math.round(n)}%`; };
export const priceText = (p: { amount: number; currency: string }, lang?: string): string => showPrice(p.amount, p.currency, lang);
