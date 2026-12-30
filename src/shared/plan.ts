/** The weekly plan. Shared by the server and the web interface. */
import type { Post } from "./types.ts";

/** Something that the app counted itself. The AI only reads it, so its numbers are right. */
export interface Finding {
  /** "g1" for what worked, "b1" for what did not. */
  id: string;
  good: boolean;
  /** From the posts of the competitors. */
  trade?: true;
  text: string;
  postId: number | null;
}
/** The last seven days. null: no network has told the number yet. */
export interface Week {
  posts: number;
  /** In the seven days before. */
  before: number;
  responses: number | null;
  views: number | null;
}

export interface PlanIdea {
  id: number;
  title: string;
  why: string;
  /** The findings that it follows from. None: something new to try. */
  basis: string[];
  /** What a picture for it could show, and the words in it. Empty when it needs none. */
  picture: string;
  words: string;
  /** What happens in a short video for it. Then it needs no picture. */
  video: string;
  /** The video that the app planned from it. The owner's browser makes the film. */
  videoId: number | null;
  /** Its picture is being made, or its video is being planned right now. */
  painting: boolean;
  /** null when it was thrown away or deleted. */
  post: Post | null;
  dropped: boolean;
}

export interface Plan {
  id: number;
  at: number;
  /** On the business's clock. */
  local: string;
  summary: string;
  findings: Finding[];
  week: Week;
  /** Too few posts to compare them with each other. */
  thin: boolean;
  /** Why there are fewer than three ideas. */
  note: string | null;
  /** Dollars. null when the price of the model is not known. */
  cost: number | null;
  ideas: PlanIdea[];
}

/** What became of an idea. */
export type Fate = "online" | "planned" | "stuck" | "unused" | "dropped" | "deleted";
export interface EarlierIdea {
  id: number;
  title: string;
  postId: number | null;
  fate: Fate;
  responses: number | null;
  /** Next to what is usual in the same channels: 0.4 means 40% more. */
  compared: number | null;
}

/** What has to be there before a plan makes sense. */
export type PlanNeed = "ai" | "business" | "channel";
export interface PlanPage {
  plan: Plan | null;
  /** The ideas of the plan before. */
  earlier: EarlierIdea[];
  /** What the app is doing while it makes a plan. */
  making: string | null;
  /** Why the last try gave no plan. */
  problem: string | null;
  needs: PlanNeed[];
  weekly: { on: boolean; weekday: number; at: string; /** One of the three may come with a short video. */ videos: boolean; next: string | null };
  /** Whether a connected channel takes videos. */
  takesVideos: boolean;
  /** What the owner put into the next plan on the pages Competitors and Ideas. */
  wishes: { id: string; topic: string; why: string }[];
}

export const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
