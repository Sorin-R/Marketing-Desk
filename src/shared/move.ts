/** Moving everything between the computer and the server. Exactly one of the two works at a time. */

/**
 * here: this copy works. there: the server works, and this copy on the computer rests. home: the computer works, and this copy on the server rests.
 * unsure and taking: the connection broke at the last step, so this copy rests until the other side has answered.
 */
export type PlaceName = "here" | "there" | "home" | "unsure" | "taking";

export interface Content { posts: number; channels: number; contacts: number; models: number; tools: number; chats: number; pictures: number; business: boolean; businesses: number }

export type MoveStep = "check" | "pictures" | "pause" | "data" | "switch" | "tidy";
export const STEPS: Record<"out" | "back", [MoveStep, string][]> = {
  out: [["check", "Ask your server"], ["pictures", "Copy the pictures"], ["pause", "Stop work here"], ["data", "Copy everything else"], ["switch", "Start on the server"]],
  back: [["check", "Ask your server"], ["pictures", "Copy the pictures"], ["pause", "Stop work on the server"], ["data", "Copy everything else"], ["switch", "Start on this computer"], ["tidy", "Empty the server"]],
};

export interface MoveJob { kind: "out" | "back"; step: MoveStep; /** Bytes. */ done: number; total: number }

/** What the server says about itself. */
export interface ServerLook {
  version: string;
  /** The number of changes to its databases. The side that receives must not be older. */
  schema: number;
  shared: number;
  place: PlaceName;
  holds: Content;
  /** Approved posts that wait for their time, and the next moment. */
  waiting: number;
  next: number | null;
  /** What does not work there, in words for the owner. */
  attention: string[];
  /** The channels are being tried out from there right now. */
  checking: boolean;
}

export interface MoveView {
  place: PlaceName;
  /** The other side. */
  name: string | null;
  url: string | null;
  since: number | null;
  job: MoveJob | null;
  /** Why the last try ended. */
  problem: string | null;
  holds: Content;
  /** Only when it was asked for: null when the server does not answer. */
  server?: ServerLook | null;
}

const count = (n: number, one: string, many = `${one}s`) => (n ? [`${n} ${n === 1 ? one : many}`] : []);
export function describeContent(c: Content): string {
  const list = [...(c.businesses > 1 ? [`${c.businesses} businesses`] : []), ...count(c.posts, "post"), ...count(c.channels, "channel"), ...count(c.contacts, "contact"), ...count(c.models, "AI model"), ...count(c.tools, "tool"), ...count(c.chats, "chat"), ...count(c.pictures, "picture or video", "pictures and videos"), ...(c.business ? ["the business profile"] : [])];
  return list.length < 2 ? (list[0] ?? "nothing") : `${list.slice(0, -1).join(", ")} and ${list.at(-1)}`;
}
export const isEmpty = (c: Content): boolean => describeContent(c) === "nothing";
