/** What the owner can add to a message in the chat, beside the words. */
import type { MediaItem } from "./types.ts";

export const MOST_ATTACHED = 10;
export const MOST_FILE = 10_000_000;
/** All PDF files that go to the AI together. The services take at least twice as much. */
export const MOST_PAPERS = 20_000_000;
/** The longest side of the small copy that the AI looks at, in pixels. More would only cost more. */
export const VIEW_SIDE = 1568;
export const MOST_VIEW = 1_900_000;

/** view: a small copy of a picture, or a few moments of a video in one picture. null: the browser could not make one. */
export type Attach = { kind: "picture" | "video"; id: number; view: number | null } | { kind: "file"; id: number };
/** The same in a message that was sent. */
export type Attached =
  | { kind: "picture" | "video"; id: number; name: string; /** null: deleted since. */ media: MediaItem | null }
  | { kind: "file"; id: number; name: string; size: number; pdf: boolean; /** Only the first part of a very long text is kept. */ cut: boolean };
