/** Videos that an AI makes from words or from one photo, and music from an AI. */
import type { Track } from "./videos.ts";

export const SHOT_SHAPES = ["story", "wide"] as const;
export type ShotShape = (typeof SHOT_SHAPES)[number];
export const RATIO: Record<ShotShape, "9:16" | "16:9"> = { story: "9:16", wide: "16:9" };

/** Lengths that are offered, as far as a model can make them. Networks take nothing under three seconds. */
export const LENGTHS = [3, 4, 5, 6, 8, 10, 12, 15, 20, 30];

export interface ShotModel {
  id: string;
  name: string;
  /** Seconds. */
  lengths: number[];
  /** "720p" and the like, the smallest first. */
  sizes: string[];
  shapes: ShotShape[];
  /** Can bring a photo to life. */
  photo: boolean;
  /** With a photo, the video gets the shape of the photo, whatever was chosen. */
  followsPhoto?: boolean;
  /** null: the service does not say. */
  sound: boolean | null;
}
export interface ShotOrder {
  idea: string;
  shape: ShotShape;
  seconds: number;
  size: string;
  /** The photo that comes to life. */
  photo: number | null;
}
/** making: the service works on it. unknown: the app was closed or the line broke, so nobody knows whether it was made and paid. */
export type ShotState = "making" | "ready" | "failed" | "unknown";
export interface Shot extends ShotOrder {
  id: number;
  state: ShotState;
  model: string;
  /** Dollars. The expected price while it is made, the real one afterwards. */
  cost: number;
  error: string | null;
  /** The finished file. null also when the owner deleted it. */
  media: number | null;
  at: number;
}
export interface Maker { id: number; label: string; provider: string }
export interface ShotView {
  /** Connections that make videos. */
  makers: Maker[];
  setup: { connectionId: number; provider: string; label: string; model: ShotModel } | null;
  models: ShotModel[];
  /** Why the models could not be read. */
  problem: string | null;
  /** Dollars a month for videos from an AI, for all businesses together. null: no limit. */
  limit: number | null;
  spent: number;
  shots: Shot[];
}
export const FIRST_LIMIT = 10;

export interface TuneModel { id: string; note: string; /** Dollars for one piece of music. */ price: number }
export interface TuneView { makers: Maker[]; setup: { connectionId: number; label: string; model: TuneModel } | null; models: TuneModel[] }
export interface Tune { track: Track; cost: number }
export const TUNE_LENGTHS = [{ seconds: 60, name: "About 1 minute" }, { seconds: 120, name: "About 2 minutes" }, { seconds: 180, name: "About 3 minutes" }];
