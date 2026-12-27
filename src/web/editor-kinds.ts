/** How this page works with an editor, whoever made it. A new one gets a file like qboboo.ts and an entry at the end. */
import type { EditorId, EditorPass } from "../shared/editor.ts";
import { openQboboo } from "./qboboo.ts";

export interface Draft { id: string; name: string; mode: "video" | "photo"; revision: number; updatedAt: number | string; bytes: number }
export interface Job { id: string; state: "queued" | "working" | "done" | "failed"; progress: number; createdAt: number | string; expiresAt: number | string | null; error?: string }
/** The open editor. */
export interface Handle {
  destroy(): void;
  setTheme(theme: "dark" | "light"): void;
  saveProject(name?: string, options?: { copy?: boolean }): Promise<Draft>;
  listProjects(): Promise<Draft[]>;
  openProject(id: string): Promise<Draft>;
  deleteProject(id: string, revision: number): Promise<unknown>;
  listExports(): Promise<Job[]>;
  downloadExport(id: string): Promise<File>;
  deleteExport(id: string): Promise<unknown>;
}
export interface OpenOptions extends EditorPass {
  container: HTMLElement; mode: "video" | "photo"; file?: File; theme: "dark" | "light"; accent: string;
  onExport: (r: { file: File; mode: "video" | "photo" }) => void; onClose: () => void; onError: (e: Error) => void;
}

export const OPEN: Record<EditorId, (options: OpenOptions) => Promise<Handle>> = { qboboo: openQboboo };
