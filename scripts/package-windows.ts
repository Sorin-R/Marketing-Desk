/**
 * Makes release/marketing-desk-VERSION-windows-x64.zip: a folder that runs on Windows without installing anything.
 * It copies the Node.js that runs this script, so run it with the Node.js version you want to ship.
 */
import { execFileSync, execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { APP_VERSION } from "../src/shared/app.ts";

if (process.platform !== "win32" || process.arch !== "x64") throw new Error("Run this on 64-bit Windows.");
const root = path.resolve(import.meta.dirname, "..");
const name = `marketing-desk-${APP_VERSION}-windows-x64`;
const out = path.join(root, "release", name);
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(path.join(out, "node"), { recursive: true });

// Always fresh, so that the package never ships older screens than its server.
execSync("npm run build", { cwd: root, stdio: "inherit" });
for (const f of ["package.json", "package-lock.json", "LICENSE", "README.md", "CHANGELOG.md", "CONTRIBUTING.md", "SECURITY.md", "PLAN.md", "NETWORKS.md", "docs", "start.cmd", "dist", "src/server", "src/shared"]) {
  fs.cpSync(path.join(root, f), path.join(out, f), { recursive: true, filter: (from) => !/docs[\\/]video$/.test(from) });
}
fs.copyFileSync(process.execPath, path.join(out, "node/node.exe"));
// The licence of Node.js asks that its text travels with every copy.
const licence = await fetch(`https://raw.githubusercontent.com/nodejs/node/${process.version}/LICENSE`);
if (!licence.ok) throw new Error(`The Node.js licence could not be read (${licence.status}).`);
fs.writeFileSync(path.join(out, "node/LICENSE"), await licence.text());
execSync("npm ci --omit=dev --ignore-scripts --no-audit --no-fund", { cwd: out, stdio: "inherit" });

// Node.js never runs TypeScript inside node_modules, and the long paths of these files can make "Extract All" fail in Windows.
for (const f of fs.readdirSync(path.join(out, "node_modules"), { recursive: true, encoding: "utf8" })) {
  if (/\.(map|[cm]?ts)$/.test(f)) fs.rmSync(path.join(out, "node_modules", f));
}

const zip = `${out}.zip`;
fs.rmSync(zip, { force: true });
// Windows brings this tar, which also writes zip files.
execFileSync(path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe"), ["-a", "-c", "-f", zip, "-C", path.dirname(out), name]);
console.log(`\n${zip}  ${(fs.statSync(zip).size / 1e6).toFixed(0)} MB`);
