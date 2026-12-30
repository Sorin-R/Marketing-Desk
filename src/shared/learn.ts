/** The page Ideas: what the business can take from its own posts and from what people write to it. Shared by the server and the web interface. */

/** A post has to be this old before it goes out in new words. */
export const OLD_ENOUGH = 90;
/** It did at least this much better than usual. */
export const WORTH_AGAIN = 1.25;
/** So much better than usual that it is worth asking why. */
export const STANDS_OUT = 1.5;
/** Fewer comments than this hold no pattern. */
export const ENOUGH_COMMENTS = 3;
export const MOST_LESSONS = 40;

export interface OldPost {
  postId: number;
  name: string;
  text: string;
  networks: string[];
  /** When it was last online for the first time, on the business's clock. */
  sentLocal: string;
  /** 2 means twice the usual responses of its channel. */
  ratio: number;
  /** It names a date or an offer that is probably over. */
  dated: boolean;
  thumb: { id: number; video: boolean } | null;
  /** The new draft is being written right now. */
  writing: boolean;
}

export interface Lesson {
  id: number;
  /** null: written by the owner, or the post was deleted. */
  postId: number | null;
  name: string;
  /** Why it probably worked, for the owner. Empty for one of the owner. */
  why: string;
  /** What to do again. The writer reads this. */
  rule: string;
  own: boolean;
}

export const QUESTION_KINDS = ["question", "problem", "wish"] as const;
export type QuestionKind = (typeof QUESTION_KINDS)[number];
export interface Question {
  id: number;
  topic: string;
  kind: QuestionKind;
  /** Different people, counted by the app. */
  people: number;
  /** The order for the writer. */
  brief: string;
  /** The business profile holds the answer. */
  known: boolean;
  /** Up to two of the comments, as long as the Inbox still has them. */
  examples: string[];
  planned: boolean;
}

export interface LearnView {
  again: { list: OldPost[]; more: number; /** The first day on which a post is old enough. null: there is one already, or no post at all. */ from: string | null };
  /** Posts that stand out and are not explained yet. */
  strong: { postId: number; name: string; ratio: number }[];
  lessons: Lesson[];
  questions: { list: Question[]; /** When the list was made, on the business's clock. */ local: string | null; /** Comments that the list could be made of. */ comments: number; /** How many of them are new since then. */ fresh: number };
  /** Both AI parts once a week by themselves. */
  auto: boolean;
  /** What it is doing right now. */
  busy: "lessons" | "questions" | null;
  problem: string | null;
  /** Dollars of the last time. null: never, or not known. */
  cost: { lessons: number | null; questions: number | null };
  hasAi: boolean;
}
