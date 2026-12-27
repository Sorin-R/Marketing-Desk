import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test } from "vitest";
import { prepare } from "../scripts/prepare.ts";

test("installs and builds the first time, then only what an update changed", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "prepare-"));
  const write = (f: string, text: string) => { fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true }); fs.writeFileSync(path.join(root, f), text); };
  write("package-lock.json", "1"); write("vite.config.ts", ""); write("src/web/main.tsx", "old"); write("src/shared/app.ts", "old");
  let ran: string[] = []; let broken = false;
  const start = () => {
    ran = [];
    prepare(root, (command) => {
      const what = command.split(" ")[1]!; ran.push(what);
      if (broken) throw new Error("no internet");
      // Like the real ones: a new installation starts with an empty folder.
      if (what === "ci") { fs.rmSync(path.join(root, "node_modules"), { recursive: true, force: true }); write("node_modules/hono/index.js", ""); } else write("dist/index.html", "");
    }, () => {});
    return ran;
  };
  expect(start()).toEqual(["ci", "run"]);
  expect(start()).toEqual([]);

  // A file from a ZIP keeps its old date.
  write("src/web/main.tsx", "new"); fs.utimesSync(path.join(root, "src/web/main.tsx"), new Date(0), new Date(0));
  expect(start()).toEqual(["run"]);
  expect(start()).toEqual([]);

  write("package-lock.json", "2"); broken = true;
  expect(start).toThrow("no internet");
  broken = false;
  expect(start()).toEqual(["ci", "run"]);

  fs.rmSync(path.join(root, "dist"), { recursive: true });
  expect(start()).toEqual(["run"]);
  fs.rmSync(root, { recursive: true });
});
