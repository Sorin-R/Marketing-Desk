/**
 * Puts a new version in the place of the old one, on Windows. start.cmd runs this while the app is not running:
 *   update-next\node\node.exe update-next\src\server\swap.ts forward
 *   update-old\node\node.exe update-old\src\server\swap.ts back
 * It uses nothing but Node.js, because the parts of the app are being moved at that moment.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const NEXT = "update-next", OLD = "update-old", PENDING = "pending.json", ABOUT = "about-update.json";
/** The databases as they were before the last update. */
export const KEPT = "before-update";
export interface About { from: string; to: string; dataDir: string }

const sleep = (ms: number): void => void Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
/** A virus scanner may hold a new file for a moment. */
function patiently(work: () => void): void {
  for (let i = 0; ; i++) {
    try {
      return work();
    } catch (e) {
      if (i >= 40 || !["EPERM", "EBUSY", "EACCES", "ENOTEMPTY"].includes((e as NodeJS.ErrnoException).code ?? "")) throw e;
      sleep(250);
    }
  }
}
const remove = (what: string): void => patiently(() => fs.rmSync(what, { recursive: true, force: true }));
/** The program that runs right now cannot be moved, only copied. */
const bring = (from: string, to: string): void => patiently(() => (path.basename(from) === "node" ? fs.cpSync(from, to, { recursive: true }) : fs.renameSync(from, to)));

/** The databases in this folder, the shared one and those of the businesses. */
export function databases(dir: string, below = ""): string[] {
  return fs.readdirSync(path.join(dir, below), { withFileTypes: true }).flatMap((f) => {
    const name = path.join(below, f.name);
    if (f.isDirectory()) return name === KEPT || name.split(path.sep).length > 2 ? [] : databases(dir, name);
    return f.name.endsWith(".db") ? [name] : [];
  });
}
/** To be called when all of them are closed. */
export function keepDatabases(dir: string): void {
  const to = path.join(dir, KEPT);
  remove(to);
  for (const f of databases(dir)) {
    fs.mkdirSync(path.dirname(path.join(to, f)), { recursive: true });
    fs.copyFileSync(path.join(dir, f), path.join(to, f));
  }
}
export function returnDatabases(dir: string): void {
  const from = path.join(dir, KEPT);
  if (!fs.existsSync(from)) return;
  for (const f of databases(from)) {
    for (const end of ["-wal", "-shm"]) remove(path.join(dir, f + end));
    patiently(() => fs.copyFileSync(path.join(from, f), path.join(dir, f)));
  }
}

export function writeLast(dataDir: string, last: { ok: boolean; from: string; to: string; said: string }): void {
  fs.writeFileSync(path.join(dataDir, "last-update.json"), JSON.stringify({ ...last, at: Date.now() }));
}

export function forward(root: string): void {
  const next = path.join(root, NEXT), old = path.join(root, OLD);
  const about = JSON.parse(fs.readFileSync(path.join(next, ABOUT), "utf8")) as About;
  remove(old);
  fs.mkdirSync(old);
  const away: string[] = [], here: string[] = [];
  try {
    for (const f of fs.readdirSync(next).filter((x) => x !== ABOUT)) {
      if (fs.existsSync(path.join(root, f))) {
        patiently(() => fs.renameSync(path.join(root, f), path.join(old, f)));
        away.push(f);
      }
      here.push(f);
      bring(path.join(next, f), path.join(root, f));
    }
    fs.writeFileSync(path.join(old, PENDING), JSON.stringify(about));
  } catch (e) {
    // Everything as it was. The old version starts again.
    for (const f of here) remove(path.join(root, f));
    for (const f of away) patiently(() => fs.renameSync(path.join(old, f), path.join(root, f)));
    writeLast(about.dataDir, { ok: false, from: about.from, to: about.to, said: `Windows did not let the app replace its files (${(e as NodeJS.ErrnoException).code ?? "unknown"}). A virus scanner or an open file can be the reason. The old version runs as before.` });
    throw e;
  }
}

/** The new version did not start. */
export function back(root: string): void {
  const old = path.join(root, OLD);
  const about = JSON.parse(fs.readFileSync(path.join(old, PENDING), "utf8")) as About;
  for (const f of fs.readdirSync(old).filter((x) => x !== PENDING)) {
    remove(path.join(root, f));
    bring(path.join(old, f), path.join(root, f));
  }
  returnDatabases(about.dataDir);
  // Without this file the app does not try to go back a second time.
  remove(path.join(old, PENDING));
  writeLast(about.dataDir, { ok: false, from: about.from, to: about.to, said: "The new version did not start, so the app went back to the old one. Your data is as it was before." });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = path.resolve(import.meta.dirname, "../../..");
  try {
    if (process.argv[2] === "back") back(root);
    else forward(root);
  } catch (e) {
    console.error("The update did not work:", e instanceof Error ? e.message : e);
    process.exitCode = 1;
  }
}
