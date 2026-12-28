/**
 * One click into the black window of the app marks text there, and Windows then stops the program at the next line that it prints.
 * Without this file the whole app would stand still until somebody presses Esc, and planned posts would not go out.
 * So the lines are printed beside the work, one after the other. In a marked window only they wait.
 */
import fs from "node:fs";

/** More lines than this do not wait. The oldest ones are left out. */
export const MOST = 500;

/** Hands lines on, one after the other. Whoever adds one never waits for it. */
export function inTurn(print: (text: string, to: number, done: () => void) => void) {
  const waiting: { text: string; to: number }[] = [];
  const ready: (() => void)[] = [];
  let busy = false;
  const next = (): void => {
    if (busy) return;
    const line = waiting.shift();
    if (!line) return ready.splice(0).forEach((f) => f());
    busy = true;
    print(line.text, line.to, () => { busy = false; next(); });
  };
  return {
    add(text: string, to: number): void {
      waiting.push({ text, to });
      if (waiting.length > MOST) waiting.shift();
      next();
    },
    /** Fulfilled when everything stands in the window. */
    printed: (): Promise<void> => new Promise((done) => { ready.push(done); next(); }),
  };
}

// Only one line at a time is on its way, so that at most one of the helpers of Node.js hangs in a marked window.
// These bytes do not pass through the stream of Node.js, therefore start.cmd sets the window to UTF-8.
const lines = inTurn((text, to, done) => fs.write(to, text, () => done()));

/** From here on nothing that the app prints can stop it. Files and pipes never stand still, so they stay as they are. */
export function printBeside(): void {
  if (process.platform !== "win32") return;
  for (const stream of [process.stdout, process.stderr]) {
    if (!stream.isTTY) continue;
    stream.write = ((chunk: string | Uint8Array, encoding?: unknown, done?: unknown) => {
      lines.add(typeof chunk === "string" ? chunk : Buffer.from(chunk).toString(), stream.fd);
      const after = typeof encoding === "function" ? encoding : done;
      if (typeof after === "function") process.nextTick(after as () => void);
      return true;
    }) as typeof stream.write;
  }
}

export const printed = lines.printed;
