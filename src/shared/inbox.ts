import type { Limits } from "./types.ts";

/** What the AI makes of a conversation. The order is the one of the filter. */
export const TALK_KINDS = {
  buyer: "May want to buy",
  question: "Question",
  problem: "Problem",
  praise: "Praise",
  spam: "Spam",
  other: "Something else",
} as const;
export type TalkKind = keyof typeof TALK_KINDS;
export const TALK_KIND_KEYS = Object.keys(TALK_KINDS) as [TalkKind, ...TalkKind[]];
/** waiting: somebody else had the last word, and the owner has not ticked it off. */
export const SHOWS = ["waiting", "done", "all"] as const;
export type Show = (typeof SHOWS)[number];

export interface InboxComment {
  id: number;
  /** Empty when the network does not say. */
  author: string;
  /** Written by the channel itself. */
  own: boolean;
  text: string;
  local: string;
  url: string | null;
  /** It has a picture, a video or a sticker, which only the network shows. */
  media: boolean;
  /** Why the network does not show this answer to people. */
  refused: string | null;
}

/** Everything under one comment that stands directly below a post. */
export interface Talk {
  id: number;
  /** Names the channel, as in the filters. */
  channel: string;
  networkName: string;
  accountLabel: string;
  /** A review of the business. It has one answer, and a new one takes its place. */
  review: boolean;
  /** `id` is the post in this app. Missing for one that was made elsewhere. */
  post: { id: number | null; text: string; url: string | null };
  /** The oldest first. */
  comments: InboxComment[];
  waiting: boolean;
  kind: TalkKind | null;
  why: string;
  /** From the AI. Empty when there is none, or when somebody wrote again after it was made. */
  suggestion: string;
  /** Numbers and addresses in the suggestion that stand nowhere in the material. */
  verify: string[];
  /** Goes in front of an answer where the network does not show who is meant. */
  mention: string;
  limits: Pick<Limits, "text" | "count" | "links">;
  /** An answer that did not go out, or of which the app does not know. */
  failed: { text: string; error: string; unsure: boolean } | null;
  sending: boolean;
  /** The person who wrote last, if they are in the contacts. Not sure when only the name is the same. */
  contact: { id: number; name: string; sure: boolean } | null;
  /** How often the person who wrote last commented in the last 90 days, if they are a regular. */
  regular: number | null;
  /** The AI is looking at it right now. */
  reading: boolean;
}

export interface InboxChannel {
  key: string;
  network: string;
  networkName: string;
  label: string;
  /** The last time that everything could be read, in the owner's time. */
  readLocal: string | null;
  note: string | null;
  /** Permissions that the key lacks. */
  cannotRead: string | null;
  cannotAnswer: string | null;
  /** The key was made before the app asked for these permissions, so they may be missing. */
  unsure: string[];
}

export interface InboxPage {
  talks: Talk[];
  total: number;
  counts: Record<Show, number>;
  /** How many there are of each kind, among those that the other filters leave. */
  kinds: Partial<Record<TalkKind, number>>;
  channels: InboxChannel[];
  /** Networks that can be connected and have comments. */
  possible: string[];
  checking: boolean;
  /** How many conversations the AI is reading at the moment. */
  sorting: number;
  /** Waiting conversations that the AI has not read yet. */
  unsorted: number;
  problem: string | null;
  auto: boolean;
  /** What the last sorting cost, in dollars. */
  cost: { dollars: number; talks: number } | null;
  hasAi: boolean;
}

export interface InboxCount { waiting: number; buyers: number }
