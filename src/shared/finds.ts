import type { EventView } from "./events.ts";
import type { LinkInfo } from "./fetched.ts";

/** What the owner saw somewhere and put into the app: a screenshot, a leaflet, a newsletter, a price list, a video. Shared by the server and the web interface. */

export const FIND_KINDS = { ad: "Ad", leaflet: "Leaflet", newsletter: "Newsletter", prices: "Price list", post: "Post", video: "Video", page: "Web page", other: "Something else" } as const;
export type FindKind = keyof typeof FIND_KINDS;

/** Small copies that go to the AI for one thing. A long screenshot is cut into several. */
export const MOST_VIEWS = 8;
/** Things that are added at once. */
export const MOST_AT_ONCE = 10;
/** A longer video says too many things for one card. */
export const LONGEST_FIND = 600;
export const MOST_NOTE = 500;

export type FindForm = "picture" | "video" | "file";
/** asks: it is read, but the owner has to say whose it is. failed: it can be tried again. */
export type FindState = "reading" | "asks" | "done" | "failed";

/** What the AI saw and heard in a video. */
export interface FilmRead {
  /** The first three seconds. */
  opening: string;
  /** How it is built, one step after the other. */
  parts: string[];
  /** Words on the screen. */
  screen: string[];
  why: string;
}
export interface FindOffer { text: string; starts: string | null; ends: string | null }
/** What stays of it after the AI has read it. */
export interface FindRead {
  kind: FindKind; title: string; summary: string;
  /** The day that stands on it, such as 2027-01-31. */
  date: string | null;
  prices: { name: string; amount: number; currency: string; unit: string; least: boolean; was: number | null }[];
  offers: FindOffer[];
  /** The name of the business that stands on it. */
  shown: string;
  /** What the AI believes, when the owner is asked. */
  guess: number | null;
  why: string; move: string; weight: 0 | 1 | 2 | 3;
  /** The face of somebody can be seen, so no picture was kept. */
  people: boolean;
  film: FilmRead | null;
  /** Word for word, without the names of private people. */
  said: string | null;
  /** Why the sound was not read. */
  unheard: string | null;
  /** It is so old that its prices do not stand beside those of today. */
  old: boolean;
}
export interface FindView {
  id: number; at: number; name: string; form: FindForm; seconds: number | null;
  state: FindState; problem: string | null;
  competitorId: number | null; competitor: string | null;
  read: FindRead | null;
  /** Small copies that were kept. */
  pictures: number[];
  /** Dollars. null: the price is not known. */
  cost: number | null;
  /** For the buttons of what follows from it. */
  event: EventView | null;
  /** Where the video stands, if the app got it from there. */
  link: Pick<LinkInfo, "url" | "network" | "by" | "byUrl"> | null;
}
export interface FindsView {
  finds: FindView[];
  competitors: { id: number; name: string }[];
  /** An AI is reading something. */
  reading: boolean;
  /** An AI model is connected. */
  hasAi: boolean;
  /** One of the models can look at pictures, or open a PDF. */
  sees: boolean; readsPdf: boolean;
  /** Who writes down what is said, and what a minute costs in dollars. null: nobody can. */
  ear: { name: string; perMinute: number } | null;
}

/** What goes with the files. */
export interface FindAbout { name: string; form: FindForm; competitorId: number | null; note: string; seconds: number | null; /** The post that this video is from. */ postId: number | null; /** The app got the video itself. This is its number on the server. */ linkId: string | null }

/** Their own words in it. Nothing of these may end up in an own post or video. */
export const theirWords = (r: FindRead): string => [r.shown, r.title, r.said ?? "", ...(r.film?.screen ?? []), ...r.offers.map((o) => o.text), ...r.prices.map((p) => p.name)].filter(Boolean).join("\n");
