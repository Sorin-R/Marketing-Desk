import { randomInt, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createHub, type Ctx, type Hub, saveSettings } from "./context.ts";
import { all, MIGRATIONS, ONE_BUSINESS, one, openDb, removeDb, run, SHARED, transaction, versionOf } from "./db.ts";
import type { Env } from "./env.ts";

/**
 * Every business has a folder with a database and pictures of its own. Only what is meant for all of them is in the shared database.
 * So a mistake in some query can never show, change or publish something of another business.
 */
export interface BusinessRow { id: string; name: string; folder: string; created_at: number }

export const SHARED_FILE = "shared.db";
export const DB_FILE = "app.db";
const LETTERS = "abcdefghijkmnpqrstuvwxyz23456789";
export const BUSINESS_ID = /^[a-z0-9]{10}$/;
const newId = (): string => Array.from({ length: 10 }, () => LETTERS[randomInt(LETTERS.length)]).join("");
/** For a business that has no name yet. */
export const shownName = (name: string): string => name.trim() || "My business";

export const rows = (hub: Hub): BusinessRow[] => all<BusinessRow>(hub.db, "SELECT * FROM businesses ORDER BY created_at, rowid");
export const nameOf = (ctx: Ctx): string => one<{ name: string }>(ctx.hub.db, "SELECT name FROM businesses WHERE id = ?", ctx.business)?.name ?? "";
export const rename = (ctx: Ctx, name: string): void => void run(ctx.hub.db, "UPDATE businesses SET name = ? WHERE id = ?", name.trim(), ctx.business);
export const folderOf = (hub: Hub, folder: string): string => path.join(hub.env.dataDir, folder);

/** Opens the shared database. The first time after an update, it is taken out of the one file that the app had before. */
export function openHub(env: Env, overrides: Partial<Hub> = {}): Hub {
  const file = path.join(env.dataDir, SHARED_FILE);
  const before = path.join(env.dataDir, DB_FILE);
  if (!fs.existsSync(file) && fs.existsSync(before)) takeApart(before, file, (overrides.now ?? Date.now)());
  const hub = createHub(env, openDb(file, SHARED), overrides);
  sweep(hub);
  return hub;
}

/**
 * Copies what all businesses share. The old file is only read here, and the new one gets its name at the very end, so if the computer
 * stops in the middle, this simply starts again. What was copied is deleted from the old file afterwards, by its own next migration.
 */
function takeApart(before: string, file: string, now: number): void {
  if (versionOf(before) > ONE_BUSINESS) {
    throw new Error(`The file ${SHARED_FILE} is missing in ${path.dirname(file)}. It holds your login, your AI models and the list of your businesses. Put it back from your copy of this folder.`);
  }
  const old = openDb(before, MIGRATIONS.slice(0, ONE_BUSINESS));
  const read = <T>(key: string): Partial<T> => JSON.parse(one<{ value: string }>(old, "SELECT value FROM settings WHERE key = ?", key)?.value ?? "{}") as Partial<T>;
  const { roles = {}, pictures } = read<{ roles: unknown; pictures: unknown }>("app");
  const { name = "" } = read<{ name: string }>("brain");
  old.close();

  const half = `${file}.new`;
  removeDb(half);
  const db = openDb(half, SHARED);
  try {
    run(db, "ATTACH DATABASE ? AS old", before);
    transaction(db, () => {
      for (const t of ["users", "sessions", "devices", "llm_connections", "llm_usage"]) {
        const columns = all<{ name: string }>(db, `PRAGMA old.table_info(${t})`).map((c) => c.name).join(", ");
        db.exec(`INSERT INTO main.${t} (${columns}) SELECT ${columns} FROM old.${t}`);
      }
      db.exec("INSERT INTO main.settings SELECT key, value FROM old.settings WHERE key IN ('server', 'place')");
      run(db, "INSERT INTO main.settings VALUES ('models', ?)", JSON.stringify({ roles, pictures }));
      const id = newId();
      run(db, "INSERT INTO businesses VALUES (?, ?, '', ?)", id, name.trim(), now);
      run(db, "UPDATE llm_usage SET business = ?", id);
    });
    db.exec("DETACH DATABASE old");
    db.exec("PRAGMA journal_mode = DELETE");
  } finally {
    db.close();
  }
  fs.renameSync(half, file);
  // The next step deletes the copied part from the old file, so the new name must be on the disk before. Windows takes care of that itself.
  if (process.platform !== "win32") {
    const folder = fs.openSync(path.dirname(file), "r");
    fs.fsyncSync(folder);
    fs.closeSync(folder);
  }
}

export function openBusiness(hub: Hub, row: BusinessRow): Ctx {
  const dataDir = folderOf(hub, row.folder);
  const { vault, now, editors, allowPrivatePages, fetch } = hub;
  return { hub, business: row.id, env: { ...hub.env, dataDir }, db: openDb(path.join(dataDir, DB_FILE)), vault, now, editors, allowPrivatePages, fetch };
}

/**
 * Makes an empty folder that is ready to be used. Until it is written into the list of businesses, it counts as a leftover,
 * so whatever goes wrong on the way, nothing of it stays behind.
 */
export function newFolder(hub: Hub, id: string): string {
  const folder = `businesses/${id}-${randomUUID().slice(0, 8)}`;
  run(hub.db, "INSERT INTO leftovers VALUES (?)", folder);
  fs.mkdirSync(folderOf(hub, folder), { recursive: true });
  return folder;
}

/** Writes a business into the list. To be called inside a transaction of the shared database, together with whatever belongs to the same step. */
export function enlist(hub: Hub, row: BusinessRow): void {
  run(hub.db, "INSERT INTO businesses VALUES (?, ?, ?, ?)", row.id, row.name, row.folder, row.created_at);
  run(hub.db, "DELETE FROM leftovers WHERE folder = ?", row.folder);
}

/** Takes businesses out of the list. Their folders are deleted afterwards, by sweep. */
export function strike(hub: Hub, gone: BusinessRow[]): void {
  for (const b of gone) {
    run(hub.db, "INSERT OR IGNORE INTO leftovers VALUES (?)", b.folder);
    run(hub.db, "DELETE FROM businesses WHERE id = ?", b.id);
  }
}

/** A new and completely empty business. It gets nothing from another one. */
export function prepareBusiness(hub: Hub, input: { name?: string; timezone?: string; id?: string }): BusinessRow {
  const id = input.id ?? newId();
  const row = { id, name: (input.name ?? "").trim(), folder: newFolder(hub, id), created_at: hub.now() };
  const ctx = openBusiness(hub, row);
  try {
    if (input.timezone) saveSettings(ctx, { timezone: input.timezone });
  } catch { /* the browser sent an unknown zone: UTC stays */ } finally {
    ctx.db.close();
  }
  return row;
}

export function createBusiness(hub: Hub, input: { name?: string; timezone?: string; id?: string } = {}): BusinessRow {
  const row = prepareBusiness(hub, input);
  transaction(hub.db, () => enlist(hub, row));
  return row;
}

/** Deletes the folders of businesses that are not in the list any more. What is still open stays until the next start. */
export function sweep(hub: Hub): void {
  for (const { folder } of all<{ folder: string }>(hub.db, "SELECT folder FROM leftovers WHERE folder NOT IN (SELECT folder FROM businesses)")) {
    try {
      const at = folderOf(hub, folder);
      // The business from before the app knew several shares its folder with the login and the key file.
      if (folder === "") {
        removeDb(path.join(at, DB_FILE));
        for (const name of ["media", "fetched"]) fs.rmSync(path.join(at, name), { recursive: true, force: true });
      } else if (/^businesses\/[a-z0-9]{10}-[0-9a-f]{8}$/.test(folder)) fs.rmSync(at, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
      run(hub.db, "DELETE FROM leftovers WHERE folder = ?", folder);
    } catch (e) {
      if (!["EBUSY", "EPERM", "EACCES", "ENOTEMPTY"].includes((e as NodeJS.ErrnoException).code ?? "")) throw e;
    }
  }
}
