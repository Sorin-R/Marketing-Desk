import fs from "node:fs";
import path from "node:path";
import { describe, expect, test } from "vitest";
import { APP_VERSION, SOURCE_URL } from "../src/shared/app.ts";

const root = path.resolve(import.meta.dirname, "..");
const read = (f: string) => fs.readFileSync(path.join(root, f), "utf8").replaceAll("\r\n", "\n");
const pages = [...fs.readdirSync(root), ...fs.readdirSync(path.join(root, "docs")).map((f) => `docs/${f}`)].filter((f) => f.endsWith(".md"));
const withoutCode = (text: string) => text.replace(/^```[\s\S]*?^```$/gm, "");
/** The address GitHub gives to a heading, and the ones a page sets itself. */
const anchors = (text: string) => new Set([...[...text.matchAll(/^<a id="([\w-]+)"><\/a>$/gm)].map((m) => m[1]!), ...[...withoutCode(text).matchAll(/^#{1,6} (.+)$/gm)].map((m) => m[1]!.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").toLowerCase().replace(/[^\p{L}\p{N} _-]/gu, "").trim().replaceAll(" ", "-"))]);

describe("the project as visitors find it", () => {
  test("the version is the same everywhere", () => {
    expect(JSON.parse(read("package.json")).version).toBe(APP_VERSION);
    expect(JSON.parse(read("package-lock.json")).version).toBe(APP_VERSION);
    expect(read("CHANGELOG.md")).toContain(`## ${APP_VERSION}\n`);
  });

  test("the address of the source code can be continued", () => {
    if (SOURCE_URL) expect(SOURCE_URL).toMatch(/^https:\/\/\S+[^/]$/);
  });

  test("links between the guides lead somewhere", () => {
    const wrong: string[] = [];
    for (const page of pages) {
      for (const [, to] of withoutCode(read(page)).matchAll(/\]\(([^)\s]+)\)/g)) {
        // Pages of GitHub, such as ../../issues, exist only there.
        if (/^[a-z]+:/i.test(to!) || /^(\.\.\/)+(issues|releases)\b/.test(to!)) continue;
        const [file, anchor] = to!.split("#") as [string, string?];
        const target = file ? path.join(path.dirname(page), file) : page;
        if (!fs.existsSync(path.join(root, target))) wrong.push(`${page}: ${to}`);
        else if (anchor && target.endsWith(".md") && !anchors(read(target)).has(anchor)) wrong.push(`${page}: ${to}`);
      }
    }
    expect(wrong).toEqual([]);
  });

  test("every guide is in the list of documents", () => {
    const list = read("docs/README.md");
    expect(pages.filter((p) => p.startsWith("docs/") && p !== "docs/README.md" && !list.includes(`(${p.slice(5)})`))).toEqual([]);
  });

  test("the packages contain every page the README leads to", () => {
    const linked = [...read("README.md").matchAll(/\]\(([A-Z]+(?:\.md)?)\)/g)].map((m) => m[1]!);
    for (const script of ["scripts/package-windows.ts", "scripts/package-server.ts"]) for (const f of linked) expect(read(script), f).toContain(`"${f}"`);
  });
});
