/**
 * start.cmd and start.sh run this when the app is used from its source code. It installs the parts and builds the screens,
 * the first time and again after an update. It must work before anything is installed, so it uses only Node.js itself.
 */
import { execSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

type Done = { parts?: string; screens?: string };

/** A short mark that changes when one of the files changes. Dates do not help: files from a ZIP can be older than the last build. */
function mark(root: string, places: string[]): string {
  const hash = createHash("sha256");
  for (const place of places) {
    const at = path.join(root, place);
    const files = fs.statSync(at).isDirectory() ? fs.readdirSync(at, { recursive: true, encoding: "utf8" }).sort().map((f) => path.join(at, f)) : [at];
    for (const f of files) if (fs.statSync(f).isFile()) hash.update(path.relative(root, f)).update("\0").update(fs.readFileSync(f)).update("\0");
  }
  return hash.digest("hex");
}

export function prepare(root: string, run: (command: string) => void, say: (line: string) => void = console.log): void {
  const note = path.join(root, "node_modules", ".marketing-desk.json");
  let done: Done = {};
  try { done = JSON.parse(fs.readFileSync(note, "utf8")); } catch { /* Nothing was prepared yet. */ }

  const parts = mark(root, ["package-lock.json"]);
  if (done.parts !== parts) {
    say(done.parts ? "Installing the parts of the new version." : "Installing. This happens only once.");
    run("npm ci --ignore-scripts --no-audit --no-fund");
  }
  const screens = mark(root, ["package-lock.json", "vite.config.ts", "src/web", "src/shared"]);
  if (done.screens !== screens || !fs.existsSync(path.join(root, "dist/index.html"))) {
    say("Building the screens.");
    run("npm run build");
  }
  fs.writeFileSync(note, JSON.stringify({ parts, screens } satisfies Done));
}

if (import.meta.main) {
  const root = path.resolve(import.meta.dirname, "..");
  try {
    prepare(root, (command) => execSync(command, { cwd: root, stdio: "inherit" }));
  } catch (error) {
    console.error(`\nThis did not work: ${(error as Error).message.split("\n")[0]}\nThe first start needs the internet. Check it and start the app again.`);
    process.exit(1);
  }
}
