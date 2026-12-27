/** What the app needs from an editor. A new one gets a file like qboboo.ts and an entry at the end. */
import type { EditorId, EditorPass, EditorState } from "../shared/editor.ts";
import { qboboo } from "./qboboo.ts";

/** Where an editor lives: its interface for programs, and the page that opens inside this app. */
export interface EditorPlace { api: string; page: string }
export interface EditorCall { place: EditorPlace; fetch: typeof fetch; key: string }
export interface EditorKind {
  place: EditorPlace;
  /** What the page of this app may load for it, and nothing else. */
  script: (place: EditorPlace) => string;
  frame: (place: EditorPlace) => string;
  /** Tries the key. This must be free. */
  look(call: EditorCall): Promise<Omit<NonNullable<EditorState["checked"]>, "at">>;
  /** "address" is the page that will hold the editor. "person" is the name of this business there, which says nothing about it. */
  open(call: EditorCall, address: string, person: string): Promise<EditorPass>;
}

export const EDITOR_KINDS: Record<EditorId, EditorKind> = { qboboo };
