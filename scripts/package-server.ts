/** Makes release/marketing-desk-VERSION-server.tar.gz: what a Linux server needs to build and run the app. docs/server.md shows how to use it. */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { APP_VERSION } from "../src/shared/app.ts";

const root = path.resolve(import.meta.dirname, "..");
const name = `marketing-desk-${APP_VERSION}-server`;
const out = path.join(root, "release", name);
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
for (const f of ["package.json", "package-lock.json", "tsconfig.json", "vite.config.ts", "LICENSE", "README.md", "CHANGELOG.md", "CONTRIBUTING.md", "SECURITY.md", "PLAN.md", "NETWORKS.md", "docs", "Dockerfile", ".dockerignore", ".env.example", "docker-compose.yml", "deploy", "src"]) fs.cpSync(path.join(root, f), path.join(out, f), { recursive: true, filter: (from) => !/docs[\\/]video$/.test(from) });
// A Windows line end would stop these on Linux.
for (const f of ["deploy/install.sh", "deploy/update.sh", "deploy/Caddyfile", "Dockerfile", "docker-compose.yml", ".env.example"]) {
  const file = path.join(out, f);
  fs.writeFileSync(file, fs.readFileSync(file, "utf8").replaceAll("\r\n", "\n"));
}
const file = `${out}.tar.gz`;
fs.rmSync(file, { force: true });
const tar = process.platform === "win32" ? path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe") : "tar";
execFileSync(tar, ["-c", "-z", "-f", file, "-C", path.dirname(out), name]);
fs.rmSync(out, { recursive: true });
console.log(`${file}  ${(fs.statSync(file).size / 1e6).toFixed(1)} MB`);
