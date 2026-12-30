/** New articles on the own website and new videos on the own YouTube, from which drafts are made. Shared by the server and the web interface. */
export type NewsState = "old" | "wait" | "writing" | "ready" | "failed" | "hidden";
export interface OwnSource {
  id: number;
  kind: "feed" | "youtube";
  name: string;
  address: string;
  /** New ones become drafts without being asked. */
  auto: boolean;
  /** Keys of the channels that get the drafts. Empty: the usual ones. */
  channels: string[];
  readLocal: string | null;
  problem: string | null;
}
export interface OwnItem { id: number; kind: OwnSource["kind"]; source: string; title: string; url: string; local: string; state: NewsState; note: string; postId: number | null }
export interface OwnNewsView {
  sources: OwnSource[];
  items: OwnItem[];
  /** Connected YouTube channels that are not on the list yet. */
  youtube: { id: number; label: string }[];
  /** Where a draft can go. */
  channels: { key: string; name: string; label: string | null; /** Not unless the owner chooses it. */ seldom: boolean; needsPicture: boolean }[];
  hasAi: boolean;
  reading: boolean;
  /** What the last draft cost, in US dollars. */
  cost: number | null;
}
export const MOST_SOURCES = 5;
/** So many drafts are written by themselves in 24 hours. A website that brings back fifty old articles must not become expensive. */
export const MOST_A_DAY = 3;
