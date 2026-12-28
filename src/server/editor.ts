/**
 * The photo and video editor of one business. Its key stays here. The browser only gets a pass that opens the editor once, for a limited time.
 * What comes back is kept as a new file, so the original is never lost.
 */
import { randomUUID } from "node:crypto";
import type { ReadableStream } from "node:stream/web";
import { EDITOR_IDS, EDITORS, type EditorId, type EditorPass, type EditorState, type EditorView } from "../shared/editor.ts";
import type { MediaItem } from "../shared/types.ts";
import { audit, type Ctx, UserError } from "./context.ts";
import { all, run } from "./db.ts";
import { EDITOR_KINDS, type EditorCall, type EditorKind } from "./editor-kinds.ts";
import { addClip, addMedia, getMedia, keepEditedFilm, sniff, wordsIn } from "./media.ts";

interface Row { id: EditorId; key: string | null; person: string; since: number | null; checked: string | null; drafts: string }
const MOST_DRAFTS = 200;
/** Counts up, so that the order is right whatever the clock says. */
const LAST = "(SELECT COALESCE(MAX(chosen), 0) + 1 FROM editors)";

export class Editor {
  #ctx: Ctx;
  #kinds: Record<string, EditorKind>;
  constructor(ctx: Ctx, kinds: Record<string, EditorKind> = EDITOR_KINDS) {
    this.#ctx = ctx;
    this.#kinds = kinds;
  }

  /** The one chosen last comes first. */
  #rows = (): Row[] => all<Row>(this.#ctx.db, "SELECT id, key, person, since, checked, drafts FROM editors ORDER BY chosen DESC, id");
  #connected(id: EditorId): Row & { key: string } {
    const row = this.#rows().find((r) => r.id === id);
    if (!row?.key) throw new UserError(`${EDITORS[id]?.name ?? "The editor"} is not connected yet. Add your key in Settings, Photo and video editor.`, 409);
    return { ...row, key: this.#ctx.vault.decrypt(row.key) };
  }
  #call = (id: EditorId, key: string): EditorCall => ({ place: this.#ctx.editors[id] ?? this.#kinds[id]!.place, fetch: this.#ctx.fetch, key });
  async #look(id: EditorId, key: string): Promise<string> {
    return JSON.stringify({ at: this.#ctx.now(), ...(await this.#kinds[id]!.look(this.#call(id, key))) } satisfies EditorState["checked"]);
  }

  view(): EditorView {
    const rows = this.#rows();
    const state = (r: Row | undefined): EditorState => ({ connected: !!r?.key, since: r?.key ? r.since : null, checked: r?.key && r.checked ? JSON.parse(r.checked) : null, drafts: r ? JSON.parse(r.drafts) : {} });
    return {
      // One that a newer version of the app knew may still be in the database.
      used: rows.find((r) => r.key && this.#kinds[r.id])?.id ?? null,
      editors: Object.fromEntries(Object.keys(this.#kinds).map((id) => [id, state(rows.find((r) => r.id === id))])) as EditorView["editors"],
    };
  }

  /** The key is tried first. One that does not work is not saved. The editor that was connected last is the one in use. */
  async connect(id: EditorId, key: string): Promise<EditorView> {
    const found = await this.#look(id, key);
    const { db, vault, now } = this.#ctx;
    // The mark for this business stays the same, because its drafts at the editor belong to it.
    run(db, `INSERT INTO editors (id, key, person, since, checked, chosen) VALUES (?1, ?2, ?3, ?4, ?5, ${LAST})
      ON CONFLICT(id) DO UPDATE SET key = ?2, since = ?4, checked = ?5, chosen = excluded.chosen`, id, vault.encrypt(key), randomUUID(), now(), found);
    audit(this.#ctx, "user", "editor.connected", { name: EDITORS[id]?.name });
    return this.view();
  }

  /** From now on, "Edit" opens this one. */
  choose(id: EditorId): EditorView {
    this.#connected(id);
    if (this.view().used === id) return this.view();
    run(this.#ctx.db, `UPDATE editors SET chosen = ${LAST} WHERE id = ?`, id);
    audit(this.#ctx, "user", "editor.chosen", { name: EDITORS[id]?.name });
    return this.view();
  }

  async test(id: EditorId): Promise<EditorView> {
    const found = await this.#look(id, this.#connected(id).key);
    run(this.#ctx.db, "UPDATE editors SET checked = ? WHERE id = ?", found, id);
    return this.view();
  }

  /** If another one is connected, that one is in use then. */
  disconnect(id: EditorId): EditorView {
    if (run(this.#ctx.db, "UPDATE editors SET key = NULL, since = NULL, checked = NULL WHERE id = ? AND key IS NOT NULL", id).changes) audit(this.#ctx, "user", "editor.removed", { name: EDITORS[id]?.name });
    return this.view();
  }

  /** `address`: the page that will hold the editor. The browser names it itself, and the app has already refused every other website. */
  async open(id: EditorId, address: string | undefined): Promise<EditorPass> {
    if (!address) throw new UserError("Your browser did not say which page this is. Please load the page again.");
    const { key, person, checked } = this.#connected(id);
    let pass: EditorPass;
    try {
      pass = await this.#kinds[id]!.open(this.#call(id, key), address, person);
    } catch (e) {
      // The key may have got another address since the last test. Then the settings say so, and how to change it.
      if (e instanceof UserError && e.status === 409) await this.test(id).catch(() => undefined);
      throw e;
    }
    const last = checked ? (JSON.parse(checked) as NonNullable<EditorState["checked"]>) : null;
    // It opened, so the key belongs to this address now, whatever the last test said.
    if (last?.address && last.address !== address) run(this.#ctx.db, "UPDATE editors SET checked = ? WHERE id = ?", JSON.stringify({ ...last, address }), id);
    return pass;
  }

  /** Remembers what a draft began with, so that a result from it is described and marked like the original. */
  remember(id: EditorId, project: string, of: number): void {
    getMedia(this.#ctx, of);
    const drafts = Object.entries({ ...this.view().editors[id].drafts, [project]: of }).slice(-MOST_DRAFTS);
    run(this.#ctx.db, "UPDATE editors SET drafts = ? WHERE id = ?", JSON.stringify(Object.fromEntries(drafts)), id);
  }

  async keepPhoto(name: string, of: number | null, bytes: Uint8Array): Promise<MediaItem> {
    if (!sniff(bytes)?.startsWith("image/")) throw new UserError("This is not a picture that the app can use.");
    const m = this.#source(of);
    // A picture made by an AI is still one after a change by hand. The money for it was spent once.
    return addMedia(this.#ctx, name, bytes, { alt: m?.alt, made: m?.made && m.mime.startsWith("image/") ? { ...(JSON.parse(m.made) as object), cost: 0, edited: m.id } : undefined });
  }

  async keepVideo(name: string, of: number | null, body: ReadableStream<Uint8Array> | null): Promise<MediaItem> {
    const added = await addClip(this.#ctx, name, body);
    const m = this.#source(of);
    return m ? keepEditedFilm(this.#ctx, added.id, m, { ai: m.ai, said: wordsIn(m), edited: m.id }) : added;
  }

  /** The original may have been deleted while the editor was open. Then the result stands on its own. */
  #source(of: number | null) {
    if (of === null) return null;
    try {
      return getMedia(this.#ctx, of);
    } catch {
      return null;
    }
  }
}

/** What the page may load from the editors, for the rules that it sends to the browser. */
export const editorSources = (places: Partial<Record<EditorId, EditorCall["place"]>>): { scripts: string[]; frames: string[] } => {
  const each = EDITOR_IDS.map((id) => [EDITOR_KINDS[id], places[id] ?? EDITOR_KINDS[id].place] as const);
  return { scripts: each.map(([k, p]) => k.script(p)), frames: each.map(([k, p]) => k.frame(p)) };
};
