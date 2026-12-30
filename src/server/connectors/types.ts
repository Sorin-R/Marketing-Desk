import { createHash } from "node:crypto";
import type { Form } from "../../shared/competitors.ts";
import type { Options } from "../../shared/options.ts";
import type { Metric, Numbers } from "../../shared/results.ts";
import type { ConnectorField, Limits, Way, Wizard } from "../../shared/types.ts";
import type { Http } from "./http.ts";

export type Credentials = Record<string, string>;

export interface MediaFile {
  name: string;
  mime: string;
  size: number;
  alt: string;
  /** Made by an AI. Some networks want to know. */
  ai?: boolean;
  width?: number;
  height?: number;
  /** The fingerprint of the file. Two files with the same name and size are still two files. */
  mark: string;
  read(): Promise<Buffer>;
}

export interface Outgoing {
  title: string;
  text: string;
  media: MediaFile[];
  /** The settings for this network, see shared/options.ts. Missing for a post that was approved before the app knew them. */
  options?: Options;
  /** The owner's own cover for the video or the article. */
  cover?: MediaFile;
  /** A PDF that takes the place of the pictures. */
  paper?: MediaFile;
  /** For networks with stories: the first file in the shape of a phone, when the post shall be a story too. */
  story?: MediaFile;
}

/** Changes with everything that people will see. What an earlier try left behind counts only for the same post. */
export const keyOf = (post: Outgoing, ...more: unknown[]): string => {
  const extra = [post.options && Object.keys(post.options).length ? post.options : null, post.cover?.mark ?? null, post.paper?.mark ?? null];
  return createHash("sha256").update(JSON.stringify([post.title, post.text, post.media.map((m) => [m.mark, m.mime, m.alt, !!m.ai]), ...more, ...(extra.some((x) => x !== null) ? [extra] : [])])).digest("hex");
};

export interface ConnectorCtx {
  creds: Credentials;
  /** Reaches only the hosts the connector declares, and hides credentials in error messages. */
  http: Http;
  /** Stays the same when one post is tried again, so a network can recognise a repeat. */
  idempotencyKey: string;
  /** Notes kept between attempts, for example which recipients already received the email. */
  state: Record<string, unknown>;
  saveState(): void;
  /** People who asked for no more email, from any list. */
  optedOut(address: string): boolean;
  /**
   * Puts a picture or a video where a network can fetch it, and returns the address. For networks that take no files.
   * It goes over the user's Facebook Page, where nobody sees it. Such a connector also sets `viaPage`.
   */
  webAddress(file: MediaFile): Promise<string>;
  /** Takes videos away again that `webAddress` put there. Says how many it could not take away. */
  clearAddresses(): Promise<number>;
  sleep(ms: number): Promise<void>;
  now(): number;
  /** A time on the clock of the business, "2026-12-24T09:30", as a moment. */
  moment(local: string): number;
}

export interface Published {
  id?: string;
  url?: string;
  /** The network keeps it for the owner, who has to finish it there. This says how. */
  waits?: string;
  /** The post is online, but something beside it did not work, such as its cover. In words for the owner. */
  note?: string;
}

/** What a network says about a post that is online. Leave out what it does not share: a missing number is not 0. */
export interface Reading {
  numbers: Numbers;
  /** The post was deleted there. */
  gone?: boolean;
  /** Why something is missing and what the user can do about it. */
  note?: string;
  /** The network gave the post its lasting name only now. */
  id?: string;
  url?: string;
}

/** What a network says about the channel itself. */
export interface AccountReading {
  /** As it is today, for example the followers. */
  now: Numbers;
  /** The last 28 days together. */
  recent?: Numbers;
  note?: string;
}

/** The number of all reactions, and of each kind. A network that has no name for a kind still counts it. */
export function reactionNumbers(list: [name: string | null | undefined, count: number][]): Numbers {
  const numbers: Numbers = { likes: 0 };
  for (const [name, count] of list) {
    numbers.likes! += count;
    if (name && count) numbers[`emoji:${name.slice(0, 40)}`] = count;
  }
  return numbers;
}

/** A post that people can see on the network right now. */
export interface OnlinePost {
  /** What `publish` returned. */
  id: string;
  title: string;
  text: string;
  /** How many pictures or videos it has. */
  media: number;
  sentAt: number;
  /** The settings that it went out with. */
  options?: Options;
}
/** A public post of another business. */
export interface TheirSeen { id: string; at: number; text: string; url: string | null; form: Form; numbers: Numbers }
/** What a network shows to everybody about another business. */
export interface Look { /** What a channel says about itself. Missing parts are not known, and an empty one is empty. */ profile?: { name?: string; about?: string; link?: string }; followers?: number; /** All posts that it ever published. */ total?: number; /** The newest ones. */ posts: TheirSeen[] }

/** gone: somebody had deleted the post there already. An id: the network keeps the changed post under a new one. */
export type Changed = "done" | "gone" | { id: string; url: string };

/** A post of the channel that people may write comments under. It may also have been made outside of this app. */
export interface SeenPost {
  id: string;
  text: string;
  url?: string;
  at: number;
  /** How many comments it has, with the answers to them. Missing when the network does not say. */
  comments?: number;
}
export interface SeenComment {
  id: string;
  /** The comment that it answers. Missing for one that stands directly under the post. */
  parent?: string;
  /** Empty when the network does not say. */
  author: string;
  /** Written by the channel itself. */
  own: boolean;
  text: string;
  at: number;
  url?: string;
  /** It has a picture, a video or a sticker, which the app does not show. */
  media?: boolean;
  /** The network does not show this answer of the channel to people. This says why. */
  refused?: string;
}
/** Reads the comments under the posts of a channel, and answers them. Only the owner sends an answer. */
export interface CommentDoor {
  /** The permission for each half. They may be the same. Missing where a key always has both. */
  needs?: { read: string; answer: string };
  /** What stands there are reviews of the business. Each one has at most one answer, and a new answer takes its place. */
  reviews?: true;
  /** So long the app may keep what it read without looking again. */
  keep?: number;
  /** What is older when the Inbox begins waits for nobody. Without it, 14 days. */
  backlog?: number;
  /** For an answer. */
  limits: Pick<Limits, "text" | "count" | "links">;
  /** The newest posts, the newest first. */
  posts(ctx: ConnectorCtx): Promise<SeenPost[]>;
  /** Everything under one post, on all levels. `all`: nothing was left out. */
  comments(ctx: ConnectorCtx, post: string): Promise<{ list: SeenComment[]; all: boolean } | "gone">;
  /** `top`: the comment directly under the post with which the conversation began. */
  answer(ctx: ConnectorCtx, to: { id: string; top: string }, text: string): Promise<{ id: string } | "gone">;
}

/** For networks where the user signs in on the network's own page, instead of copying a key. */
export interface SignIn {
  /** The network sends people back only to their own computer, also when the app runs on a server. */
  local?: true;
  /** What the network calls this computer. Without it, 127.0.0.1. */
  host?: "localhost";
  /** The page on which the user says yes. `verifier` proves later that the same app asks for the keys. */
  page(app: { id: string }, o: { back: string; state: string; verifier: string }): string;
  /** Swaps the code that the user came back with for keys. */
  keys(ctx: ConnectorCtx, o: { code: string; back: string; verifier: string }): Promise<Credentials>;
  /** What only the user can decide, for example on which board. The network knows the choices. */
  ask?(ctx: ConnectorCtx): Promise<{ who: string; fields: ConnectorField[] }>;
  /** Turns the answers into what the app keeps. Without it, they are kept as they are. */
  settle?(ctx: ConnectorCtx, answers: Credentials): Promise<Credentials>;
}

/**
 * The connector package format. Adding a network means adding one of these.
 * A connector made in the chat is wrapped into the same format, see tools/connectors.ts.
 */
export interface Connector {
  network: string;
  name: string;
  description: string;
  fields: ConnectorField[];
  /** Steps shown to the user while connecting. */
  guide: string[];
  /** Opens a longer guide instead of the plain form. */
  wizard?: Wizard;
  /** Then `fields` are the two keys of the user's own app at the network. */
  signIn?: SignIn;
  /**
   * The fields that together name the account, or "label" for the name that `verify` returned. Connecting the same
   * one again renews its login details, and after a disconnect it gets its posts back. Without it, everything counts.
   */
  identity?: readonly string[];
  limits: Limits;
  /** The only hosts this connector may contact. */
  hosts(creds: Credentials): string[];
  /** Its pictures go over the user's Facebook Page. Without a connected one, it takes only text. */
  viaPage?: true;
  /** Turns what the user typed into what the app keeps, for example a key for an hour into a lasting one. */
  login?(ctx: ConnectorCtx): Promise<Credentials>;
  /**
   * Gets a new key long before the saved one runs out. The app asks every hour. null: it is still fresh. `until` in the
   * login details says when it ends. With `ends` there too, the key is good only for an hour or so: then the app
   * asks at the moment it needs one, and gets a new one every time.
   */
  renew?(ctx: ConnectorCtx): Promise<Credentials | null>;
  /**
   * Checks the credentials without posting anything. Returns the account name to show. `note`: what the key does not
   * allow. `seen`: what the network says about the key, kept for finding problems. It never holds the key itself.
   */
  verify(ctx: ConnectorCtx): Promise<{ label: string; limits?: Partial<Limits>; note?: string; seen?: Record<string, unknown> }>;
  publish(ctx: ConnectorCtx, post: Outgoing): Promise<Published>;
  /** Usual settings that were asked when the channel was connected. */
  usual?(creds: Credentials): Options;
  /** Settings that this key is not enough for, and what the owner can do about it. */
  cannot?(creds: Credentials): Record<string, string>;
  /** Settings of which only the network knows the choices, by the word in `from` of shared/options.ts. */
  choices?(ctx: ConnectorCtx, what: string): Promise<{ value: string; label: string }[]>;
  /** Reads how posts did, by the ids that `publish` returned. One answer for each id, in the same order. */
  numbers?(ctx: ConnectorCtx, ids: string[]): Promise<Reading[]>;
  /** How many posts fit into one question. Without it, one. */
  numbersAtOnce?: number;
  /** Reads the numbers of the channel itself, such as its followers. */
  account?(ctx: ConnectorCtx): Promise<AccountReading>;
  /** What the Metrics page should know about this network. */
  measures?: {
    /** All that `numbers` can bring. */
    post: Metric[];
    /** The network's own words, where they differ from the usual ones. */
    words?: Partial<Record<Metric, string>>;
    /** One sentence about what the network does not tell. */
    silent?: string;
  };
  /** Replaces the title and text of a post that is online. Its pictures stay. Only the owner starts this. */
  edit?(ctx: ConnectorCtx, post: OnlinePost, next: { title: string; text: string }): Promise<Changed>;
  /** Deletes a post from the network. Only the owner starts this. */
  remove?(ctx: ConnectorCtx, post: OnlinePost): Promise<Changed>;
  /** What people write under the posts. */
  inbox?: CommentDoor;
  /** Reads the public profile of another business and its newest posts, by the name in `Spot` of shared/competitors.ts. Without `creds` for networks that show it to everybody. */
  look?(ctx: ConnectorCtx, name: string): Promise<Look>;
  /** The newest public videos of the own channel, also those that did not come from this app. */
  latest?(ctx: ConnectorCtx): Promise<{ id: string; at: number; title: string; text: string; url: string }[]>;
  /** Public posts of anybody that contain these words, for each of them the newest first. All in one go, so that one sign-in is enough. */
  search?(ctx: ConnectorCtx, phrases: string[], since: number): Promise<Found[]>;
  /** Rules that are known without asking the network, for example a time limit. */
  ways?(post: Pick<OnlinePost, "media" | "sentAt" | "options">, state: Record<string, unknown>, now: number): { edit?: Way; remove?: Way };
}

export interface Said { id: string; at: number; author: string; text: string; url: string | null; /** The text is written like a web page. */ html?: boolean }
/** whole: false when there were more. Then a post that is missing may still be there. */
export interface Found { posts: Said[]; whole: boolean; /** What the owner can do so that more is found. */ note?: string }

/**
 * retry:   certainly not posted, a later attempt may work.
 * fatal:   certainly not posted, and trying again will not help.
 * unknown: the connection broke at the moment of posting. It must not be sent again automatically.
 */
export class PublishError extends Error {
  kind: "retry" | "fatal" | "unknown";
  retryAfter: number | null;
  /** The login details no longer work, so every other post to this account would fail too. */
  login = false;
  /** The network's own words and number for it, kept for finding problems. */
  code?: string | number;
  said?: string;
  /** The permission that the key lacks. */
  needs?: string;
  /** Nothing works for this account until the owner has done something at the network. */
  stuck?: boolean;
  constructor(kind: PublishError["kind"], message: string, retryAfter: number | null = null) {
    super(message);
    this.name = "PublishError";
    this.kind = kind;
    this.retryAfter = retryAfter;
  }
}
