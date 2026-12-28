import { expect, test } from "vitest";
import { inTurn, MOST } from "../src/server/window.ts";

const soon = () => new Promise((r) => setTimeout(r, 5));

test("a window that stands still holds back only the lines, and they come in the right order afterwards", async () => {
  const seen: string[] = [];
  let press = () => {};
  const { add, printed } = inTurn((text, to, done) => { seen.push(`${to} ${text}`); if (seen.length === 1) press = done; else setTimeout(done, 0); });
  // The first line hangs. Adding more returns at once, and nothing else is handed on.
  add("one", 1); add("two", 2); add("three", 1);
  let ready = false;
  const all = printed().then(() => (ready = true));
  await soon();
  expect(seen).toEqual(["1 one"]);
  expect(ready).toBe(false);
  press();
  await all;
  expect(seen).toEqual(["1 one", "2 two", "1 three"]);
});

test("lines that wait for days do not fill the memory, and the newest are kept", async () => {
  const seen: string[] = [];
  let press = () => {};
  const { add, printed } = inTurn((text, _, done) => { seen.push(text); if (seen.length === 1) press = done; else done(); });
  for (let n = 0; n <= MOST + 20; n++) add(String(n), 1);
  press();
  await printed();
  expect(seen).toHaveLength(MOST + 1);
  expect(seen.slice(0, 2)).toEqual(["0", "21"]);
  expect(seen.at(-1)).toBe(String(MOST + 20));
});

test("nobody waits when there is nothing to print", async () => {
  await inTurn(() => { throw new Error("nothing was added"); }).printed();
});
