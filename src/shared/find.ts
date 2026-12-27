/** Finding posts. Shared by the server and the web interface. */
import type { Post, PostStatus, TargetStatus } from "./types.ts";

/** Where a post stands, in the words of its owner. One post can be in several, for example online in one channel and stuck in another. */
export const STATES = ["needs", "draft", "review", "planned", "online", "deleted"] as const;
export type PostState = (typeof STATES)[number];
export const STATE_NAME: Record<PostState, string> = { needs: "Needs you", draft: "Drafts", review: "To approve", planned: "Planned", online: "Published", deleted: "Deleted" };

export const KINDS = { text: "Text only", picture: "With a picture", video: "With a video" } as const;
export type Kind = keyof typeof KINDS;
export const SORTS = { new: "Newest first", old: "Oldest first", responses: "Most responses", views: "Most views" } as const;
export type Sort = keyof typeof SORTS;

/** The channels that wait for a decision of the owner. */
export const NEEDS_YOU: TargetStatus[] = ["assist", "unknown", "missed", "failed"];

export function statesOf(status: PostStatus, targets: { status: TargetStatus; gone: boolean }[]): PostState[] {
  const some = (test: (t: { status: TargetStatus; gone: boolean }) => boolean) => targets.some(test);
  const online = (t: { status: TargetStatus; gone: boolean }) => (t.status === "sent" || t.status === "done") && !t.gone;
  return [
    some((t) => NEEDS_YOU.includes(t.status)) && "needs",
    status === "draft" && "draft",
    status === "review" && "review",
    status === "approved" && some((t) => t.status === "queued" || t.status === "sending") && "planned",
    some(online) && "online",
    !some(online) && some((t) => t.status === "removed" || t.gone) && "deleted",
  ].filter((s): s is PostState => s !== false);
}

export interface PostFilter {
  /** Words that all have to be in the title, the text or the campaign. */
  q?: string;
  /** "facebook/3", or "tiktok/" for a channel without an account. */
  channel?: string;
  state?: PostState;
  kind?: Kind;
  campaign?: string;
  /** Days on the business's clock, "2026-12-24", both included. */
  from?: string;
  to?: string;
  sort?: Sort;
  limit?: number;
}
export interface FoundPosts {
  posts: Post[];
  /** How many fit, also those beyond the limit. */
  total: number;
  /** How many fit in each state, if everything else in the filter stays. */
  states: Record<PostState | "all", number>;
  /** What there is to choose from, over all posts. */
  channels: { key: string; name: string; label: string | null }[];
  campaigns: string[];
}

/** What a post is called in lists: its title, or how its text begins, cut after a whole word. */
export function postName({ title, text }: { title: string; text: string }): string {
  const words = text.replace(/\s+/g, " ").trim();
  if (title || words.length <= 70) return title || words || "Untitled post";
  const start = [...words].slice(0, 70).join("");
  return `${start.slice(0, start.lastIndexOf(" ") > 40 ? start.lastIndexOf(" ") : undefined).replace(/[\s.,;:!?–-]+$/, "")}…`;
}
