/** An answer to something that a competitor did: several posts and a letter, all waiting for the owner. */
import type { PostStatus } from "./types.ts";

export const ANSWER_POSTS = [2, 3, 4, 5] as const;
export const ANSWER_DAYS = [7, 14, 28] as const;

export interface AnswerView {
  id: number; at: number; title: string;
  /** What it answers. null: the competitor was removed. */
  event: { id: number; title: string; competitor: string } | null;
  posts: { id: number; title: string; status: PostStatus; at: number | null; channels: string[]; why: string; picture: string }[];
  /** postId: it is a post of the channel Email. Without that channel the owner copies it. */
  letter: { subject: string; text: string; postId: number | null } | null;
  cost: number | null; note: string | null;
}
export interface AnswersView {
  list: AnswerView[];
  working: { event: number; title: string; stage: string } | null;
  problem: string | null;
  /** What is missing before the app can write. */
  needs: ("ai" | "business" | "channel")[];
  /** The channel Email is connected with recipients, so the letter can wait there. */
  mail: boolean;
}
