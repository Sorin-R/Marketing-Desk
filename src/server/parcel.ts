import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { Content } from "../shared/move.ts";
import { type BusinessRow, DB_FILE, enlist, folderOf, newFolder, prepareBusiness, rows, SHARED_FILE, strike } from "./businesses.ts";
import { type Ctx, getSettings, type Hub } from "./context.ts";
import { all, type Db, MIGRATIONS, one, openDb, run, SHARED, transaction } from "./db.ts";
import { type Place, savePlace } from "./place.ts";
import type { Vault } from "./vault.ts";

/*
 * What travels between the computer and the server: one file with what all businesses share, one file for each business, and the pictures.
 * Each side keeps its own login and its own connection to the other one. These are never written into a file.
 */

/** The names of the databases in a move. Everything else is a picture or a video. */
export const DATA = /^(shared|[a-z0-9]{10})\.db$/;
const SHARED_PART = "shared.db";
const partOf = (id: string) => `${id}.db`;
const AI = ["llm_connections", "llm_usage", "ai_accounts"];
/** Everything that is encrypted with the key of one place. */
type Sealed = readonly (readonly [table: string, column: string])[];
const OF_BUSINESS: Sealed = [["accounts", "credentials"], ["tools", "settings"], ["phone", "token"], ["editors", "key"], ["ad_library", "key"]];
const OF_ALL: Sealed = [["llm_connections", "api_key"], ["ai_accounts", "keys"]];

function lockAnew(db: Db, sealed: Sealed, from: Vault, to: Vault): void {
  for (const [t, column] of sealed) {
    for (const r of all<{ id: string | number; value: string }>(db, `SELECT id, ${column} AS value FROM ${t} WHERE ${column} IS NOT NULL`)) run(db, `UPDATE ${t} SET ${column} = ? WHERE id = ?`, to.encrypt(from.decrypt(r.value)), r.id);
  }
}

/** Changes a file that nobody else uses, in one step, and leaves it as one plain file without the helpers of an open database. */
function change<T>(file: string, steps: string[], work: (db: Db) => T): T {
  const db = openDb(file, steps);
  try {
    // Whatever is replaced here is wiped, not only marked as free.
    db.exec("PRAGMA secure_delete = ON");
    const result = transaction(db, () => work(db));
    db.exec("PRAGMA journal_mode = DELETE");
    return result;
  } finally {
    db.close();
  }
}

function mustBeWhole(db: Db): void {
  const { integrity_check: found } = one<{ integrity_check: string }>(db, "PRAGMA integrity_check")!;
  if (found !== "ok") throw new Error(`A file that arrived is damaged: ${found}`);
}

const columns = (db: Db, table: string): string => all<{ name: string }>(db, `PRAGMA main.table_info("${table}")`).map((c) => `"${c.name}"`).join(", ");
function copyFrom(db: Db, file: string, more: () => void): void {
  run(db, "ATTACH DATABASE ? AS src", file);
  try {
    transaction(db, () => {
      for (const t of AI) db.exec(`DELETE FROM main.${t}`);
      for (const t of AI) db.exec(`INSERT INTO main.${t} (${columns(db, t)}) SELECT ${columns(db, t)} FROM src.${t}`);
      db.exec("DELETE FROM main.settings WHERE key = 'models'; INSERT INTO main.settings SELECT key, value FROM src.settings WHERE key = 'models';");
      more();
    });
  } finally {
    db.exec("DETACH DATABASE src");
  }
}

/** People who asked for no more email, and links in letters to ask for it. Nobody is ever forgotten, whichever side heard of it. */
interface Stops { optouts: { address: string; at: number; source: string }[]; links: { token: string; address: string }[] }
const stopsOf = (db: Db): Stops => ({
  optouts: all(db, "SELECT address, at, source FROM optouts"),
  links: all(db, `SELECT token, address FROM stop_links UNION ${["letters", "tool_mail"].map((t) => `SELECT token, address FROM ${t} WHERE status IN ('sent', 'unknown', 'sending') AND address <> ''`).join(" UNION ")}`),
});
const stopsLeft = (hub: Hub, id: string): Stops => ({
  optouts: all(hub.db, "SELECT address, at, source FROM optouts WHERE business = ?", id),
  links: all(hub.db, "SELECT token, address FROM stop_links WHERE business = ?", id),
});
function addStops(db: Db, s: Stops): void {
  for (const o of s.optouts) run(db, "INSERT OR IGNORE INTO optouts VALUES (?, ?, ?)", o.address, o.at, o.source);
  for (const l of s.links) run(db, "INSERT OR IGNORE INTO stop_links (token, address) VALUES (?, ?)", l.token, l.address);
}

/** On Windows, a virus scanner may hold a new file for a moment. Node has an option to try again, but it does nothing for this error. */
export function dropFolder(dir: string): void {
  for (let tries = 1; ; tries++) {
    try {
      return fs.rmSync(dir, { recursive: true, force: true });
    } catch (e) {
      if (tries > 8 || !["EPERM", "EBUSY", "ENOTEMPTY"].includes((e as NodeJS.ErrnoException).code ?? "")) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25 * tries);
    }
  }
}

/** Writes everything that travels into a folder. Keys and passwords are locked with the key of this one move. */
export function pack(hub: Hub, businesses: Ctx[], dir: string, lock: Vault): FileInfo[] {
  dropFolder(dir);
  fs.mkdirSync(dir, { recursive: true });
  for (const b of businesses) {
    const file = path.join(dir, partOf(b.business));
    // A copy without anything that was deleted.
    run(b.db, "VACUUM INTO ?", file);
    change(file, MIGRATIONS, (db) => {
      lockAnew(db, OF_BUSINESS, hub.vault, lock);
      addStops(db, stopsLeft(hub, b.business));
    });
  }
  const shared = path.join(dir, SHARED_PART);
  const db = openDb(shared, SHARED);
  try {
    copyFrom(db, path.join(hub.env.dataDir, SHARED_FILE), () => {
      db.exec("INSERT INTO main.businesses SELECT * FROM src.businesses ORDER BY rowid");
      lockAnew(db, OF_ALL, hub.vault, lock);
    });
    db.exec("PRAGMA journal_mode = DELETE");
  } finally {
    db.close();
  }
  // Windows can still show a helper file of the database for a moment after it was deleted.
  return fs.readdirSync(dir).filter((name) => DATA.test(name)).map((name) => ({ name, size: sizeOf(path.join(dir, name)), sha256: hashOf(path.join(dir, name)) }));
}

/**
 * Takes the place of everything here. Every business is made ready in a new folder first. Then one single step in the shared database
 * switches over, so either everything arrives or nothing changes. If it stops before that step, it can be done again.
 */
export function unpack(hub: Hub, here: Ctx[], dir: string, lock: Vault, place: Place, find: (name: string) => string | null): void {
  const shared = path.join(dir, SHARED_PART);
  const coming = change(shared, SHARED, (db) => (mustBeWhole(db), all<BusinessRow>(db, "SELECT * FROM businesses ORDER BY rowid")));
  // Somebody may have written down on the empty server who must get no email. Nobody knows for which business, so it counts for each.
  const others = here.filter((c) => !coming.some((b) => b.id === c.business)).map((c) => ({ ...stopsOf(c.db), links: [] }));
  const ready = coming.map((b) => {
    const folder = newFolder(hub, b.id);
    const file = path.join(folderOf(hub, folder), DB_FILE);
    fs.copyFileSync(path.join(dir, partOf(b.id)), file);
    const before = here.find((c) => c.business === b.id);
    const pictures = change(file, MIGRATIONS, (db) => {
      mustBeWhole(db);
      lockAnew(db, OF_BUSINESS, lock, hub.vault);
      for (const s of [stopsLeft(hub, b.id), ...(before ? [stopsOf(before.db)] : []), ...others]) addStops(db, s);
      return all<{ file: string }>(db, "SELECT file FROM media UNION ALL SELECT file FROM sounds UNION ALL SELECT file FROM music").map((m) => m.file);
    });
    const media = path.join(folderOf(hub, folder), "media");
    fs.mkdirSync(media);
    for (const name of pictures) {
      const from = FILE.test(name) && find(name);
      if (from) sameFile(from, path.join(media, name));
    }
    return { ...b, folder };
  });
  copyFrom(hub.db, shared, () => {
    lockAnew(hub.db, OF_ALL, lock, hub.vault);
    strike(hub, rows(hub));
    for (const b of ready) enlist(hub, b);
    savePlace(hub, place);
  });
}

/** The same file under a second name, without a second copy on the disk where that is possible. */
function sameFile(from: string, to: string): void {
  try {
    fs.linkSync(from, to);
  } catch {
    fs.copyFileSync(from, to);
  }
}

/** Deletes everything that travels, and leaves one empty business. The links in letters that went out from here go on working. */
export function empty(hub: Hub, here: Ctx[], place: Place): void {
  const fresh = prepareBusiness(hub, { timezone: here[0] && getSettings(here[0]).timezone });
  const stops = here.map((c) => ({ id: c.business, ...stopsOf(c.db) }));
  transaction(hub.db, () => {
    for (const s of stops) {
      for (const o of s.optouts) run(hub.db, "INSERT OR IGNORE INTO optouts VALUES (?, ?, ?, ?)", s.id, o.address, o.at, o.source);
      for (const l of s.links) run(hub.db, "INSERT OR IGNORE INTO stop_links VALUES (?, ?, ?)", l.token, l.address, s.id);
    }
    strike(hub, rows(hub));
    for (const t of AI) run(hub.db, `DELETE FROM ${t}`);
    run(hub.db, "DELETE FROM settings WHERE key = 'models'");
    enlist(hub, fresh);
    savePlace(hub, place);
  });
  // What was deleted can still be read in the file until it is written anew.
  hub.db.exec("VACUUM; PRAGMA wal_checkpoint(TRUNCATE);");
}

/** Everybody who asked the letters of this side for no more email, for the other side. */
export interface Stop { business: string; address: string; at: number; source: string }
export const everyStop = (hub: Hub, here: Ctx[]): Stop[] => [
  ...all<Stop>(hub.db, "SELECT business, address, at, source FROM optouts"),
  ...here.flatMap((c) => stopsOf(c.db).optouts.map((o) => ({ business: c.business, ...o }))),
];

/** Somebody pressed the link in a letter that went out from here before everything moved away. */
export function stopFromBefore(hub: Hub, token: string): Stop | null {
  const l = one<{ business: string; address: string }>(hub.db, "SELECT business, address FROM stop_links WHERE token = ?", token);
  if (!l) return null;
  const stop = { business: l.business, address: l.address.trim().toLowerCase(), at: hub.now(), source: "person" };
  run(hub.db, "INSERT OR IGNORE INTO optouts VALUES (?, ?, ?, ?)", stop.business, stop.address, stop.at, stop.source);
  return stop;
}

/** What is in this copy. known: the businesses and tools of the other side. They do not count, because they were only on loan. */
export function contents(hub: Hub, here: Ctx[], known: Record<string, string[]> = {}): Content {
  const sum = (table: string) => here.reduce((n, c) => n + one<{ n: number }>(c.db, `SELECT COUNT(*) AS n FROM ${table}`)!.n, 0);
  return {
    posts: sum("posts"), channels: sum("accounts"), contacts: sum("contacts"), chats: sum("chats"), pictures: sum("media WHERE version_of IS NULL"),
    models: one<{ n: number }>(hub.db, "SELECT COUNT(*) AS n FROM llm_connections")!.n,
    tools: here.reduce((n, c) => n + all<{ id: string }>(c.db, "SELECT id FROM tools").filter((t) => !known[c.business]?.includes(t.id)).length, 0),
    // Whoever wrote down the competitors has begun with this business too.
    business: here.some((c) => !!one(c.db, "SELECT 1 FROM settings WHERE key = 'brain' UNION ALL SELECT 1 FROM competitors")),
    businesses: here.filter((c) => !known[c.business]).length,
  };
}

/* Pictures and videos */

export const FILE = /^[0-9a-f-]{36}\.(jpg|png|gif|webp|mp4|mov|wav|mp3|m4a|ogg|flac)$/;
export interface FileInfo { name: string; size: number; sha256: string }
const mediaDir = (ctx: Ctx): string => path.join(ctx.env.dataDir, "media");

export const sizeOf = (file: string): number => fs.statSync(file, { throwIfNoEntry: false })?.size ?? -1;
export function hashOf(file: string): string {
  const hash = createHash("sha256");
  const handle = fs.openSync(file, "r");
  try {
    const part = Buffer.alloc(1_000_000);
    for (let n = fs.readSync(handle, part); n > 0; n = fs.readSync(handle, part)) hash.update(part.subarray(0, n));
  } finally {
    fs.closeSync(handle);
  }
  return hash.digest("hex");
}

/** Where a picture is, in whichever business. The names are random, so a file with the same name and size is the same file. */
export function findFile(here: Ctx[], name: string, size?: number): string | null {
  for (const c of here) {
    const file = path.join(mediaDir(c), name);
    const real = sizeOf(file);
    if (real >= 0 && (size === undefined || real === size)) return file;
  }
  return null;
}
/** Every file that belongs to a picture, a video, a voice or music and is really there. The app says itself when one is missing. */
export const mediaFiles = (here: Ctx[]): FileInfo[] =>
  here.flatMap((c) => all<FileInfo>(c.db, "SELECT file AS name, size, sha256 FROM (SELECT id, file, size, sha256 FROM media ORDER BY id) UNION ALL SELECT file, size, sha256 FROM sounds UNION ALL SELECT file, size, sha256 FROM music").filter((m) => FILE.test(m.name) && sizeOf(path.join(mediaDir(c), m.name)) === m.size).map((m) => ({ ...m })));
