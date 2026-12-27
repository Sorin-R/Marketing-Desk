/** The photo and video editors that open inside this app. Each business chooses one and connects it with a key of its own. */
import type { MediaItem } from "./types.ts";

/**
 * Every editor that can be chosen. A new one needs an entry here, its part in the server (editor-kinds.ts there),
 * the way to open it (editor-kinds.ts of the page) and its steps in the settings (editor-guides.tsx).
 */
export const EDITORS = {
  qboboo: {
    name: "Qboboo",
    about: "For photos and videos, with drafts. Free, with an account and a key of your own. It works on the servers of Qboboo.",
    /** Where the owner gets the key. */
    dashboard: "https://sdk.qboboo.com/",
    mostBytes: 96 * 1024 * 1024,
    mostMinutes: 10,
  },
} as const satisfies Record<string, EditorFacts>;
export interface EditorFacts { name: string; about: string; dashboard: string; mostBytes: number; mostMinutes: number }
export type EditorId = keyof typeof EDITORS;
export const editorName = (id: EditorId): string => (EDITORS as Record<string, EditorFacts>)[id]!.name;
export const EDITOR_IDS = Object.keys(EDITORS) as [EditorId, ...EditorId[]];

/** What was used this month, and how much the plan allows. null: the editor did not say. */
export interface EditorUse { plan: string | null; openings: Share | null; videos: Share | null; storage: Share | null }
export interface Share { used: number; most: number }
export interface EditorState {
  connected: boolean;
  since: number | null;
  /** What the last test said. "address" is the one that the editor knows for this key. */
  checked: (EditorUse & { at: number; address: string | null }) | null;
  /** Drafts at this editor, and the file here that each one began with. */
  drafts: Record<string, number>;
}
export interface EditorView {
  /** The one that "Edit" opens. null: none is connected. */
  used: EditorId | null;
  editors: Record<EditorId, EditorState>;
}
/** A pass for one opening. It ends after a while. */
export interface EditorPass { sessionToken: string; editorOrigin: string; expiresAt: number }

export const kindOf = (m: { mime: string }): "photo" | "video" => (m.mime.startsWith("video/") ? "video" : "photo");
/** A moving GIF would come out as a still picture. */
export const canEdit = (m: { mime: string }): boolean => m.mime.startsWith("video/") || /^image\/(jpeg|png|webp)$/.test(m.mime);
/** Films of phones are often in a form that browsers cannot open, or too large. Then an MP4 is made first. */
export const needsMp4 = (m: Pick<MediaItem, "mime" | "size">, most: number): boolean => m.mime.startsWith("video/") && (m.mime !== "video/mp4" || m.size > most);
