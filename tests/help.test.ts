import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { howTo } from "../scripts/how-to.ts";
import { PARTS } from "../src/web/help/topics.ts";

const topics = PARTS.flatMap((p) => p.topics);
const words = (t: (typeof topics)[number]) => [t.what, t.needs, t.care, ...t.steps, t.see, t.know].filter((x) => x !== undefined);
const files = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((f) => (f.isDirectory() ? files(path.join(dir, f.name)) : /\.tsx?$/.test(f.name) ? [path.join(dir, f.name)] : []));

describe("The page Help", () => {
  it("has every topic once, and each number leads to a topic", () => {
    const ids = topics.map((t) => t.id);
    expect(new Set([...ids, ...PARTS.map((p) => `part ${p.id}`)]).size).toBe(ids.length + PARTS.length);
    for (const text of [...PARTS.map((p) => p.about), ...topics.flatMap(words)]) for (const [, id] of text.matchAll(/\{([\w-]+)\}/g)) expect(ids).toContain(id);
  });

  it("has a picture file for each topic that shows one, and none too many", () => {
    const there = fs.readdirSync("src/web/help/img").map((f) => f.replace(".webp", "")).sort();
    expect(topics.filter((t) => t.picture).map((t) => t.id).sort()).toEqual(there);
    for (const t of topics) if (t.picture) expect(t.picture.width * t.picture.height).toBeGreaterThan(0);
  });

  it("opens an existing topic from each page", () => {
    const source = files("src/web").map((f) => fs.readFileSync(f, "utf8")).join("\n");
    const used = [...source.matchAll(/<Title help="([\w-]+)"/g)].map((m) => m[1]!);
    const inSettings = /const HELP: [^=]+= \{([^}]+)\}/.exec(fs.readFileSync("src/web/pages/Settings.tsx", "utf8"))![1]!;
    used.push(...[...inSettings.matchAll(/"([\w-]+)"/g)].map((m) => m[1]!), "sales", "metrics", "key");
    expect(used.length).toBeGreaterThan(20);
    for (const id of used) expect(topics.map((t) => t.id)).toContain(id);
  });

  it("says the same on GitHub", () => {
    const page = howTo();
    // Different? Run: npm run how-to
    expect(fs.readFileSync("docs/how-to.md", "utf8").replaceAll("\r\n", "\n")).toBe(page);
    for (const [, id] of page.matchAll(/\]\(#([\w-]+)\)/g)) expect(page).toContain(`<a id="${id}"></a>`);
    for (const [, file] of page.matchAll(/<img src="\.\.\/([^"]+)"/g)) expect(fs.existsSync(file!)).toBe(true);
  });

  it("names only what the app says", () => {
    // The names on pages of other companies stand in the guides of the app and in the documents.
    const said = [...files("src").filter((f) => !f.includes("topics.ts")), "README.md", ...fs.readdirSync("docs").filter((f) => f.endsWith(".md") && f !== "how-to.md").map((f) => `docs/${f}`)].map((f) => fs.readFileSync(f, "utf8")).join("\n").replaceAll("&nbsp;", " ");
    const missing = topics.flatMap((t) => words(t).flatMap((text) => [...text.matchAll(/\*\*(.+?)\*\*/g)].map((m) => m[1]!.replace(/:$/, "")).filter((name) => !said.includes(name)).map((name) => `${t.id}: ${name}`)));
    // "Assets" is on the page of GitHub. The heading of the best posts is put together from two words, and the name of the channel is put into the names of its files.
    expect(missing.filter((m) => !["windows: Assets", "metrics: Best posts by views", "chatgpt: On a server or from a phone,", "own-files: What YouTube gets", "own-files: Use other files for YouTube"].includes(m))).toEqual([]);
  });
});
