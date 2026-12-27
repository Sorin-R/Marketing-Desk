import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach } from "vitest";
import { createBusiness, openBusiness, openHub, rows } from "../../src/server/businesses.ts";
import type { Ctx, Hub } from "../../src/server/context.ts";
import { loadEnv } from "../../src/server/env.ts";

const cleanup: (() => void | Promise<void>)[] = [];
export const later = (fn: () => void | Promise<void>) => void cleanup.push(fn);
afterEach(async () => {
  for (const fn of cleanup.splice(0).reverse()) await fn();
});

export interface Options { env?: Record<string, string>; fetch?: typeof fetch; allowPrivatePages?: boolean }

/** What all businesses share, in a folder of its own, and a clock the test controls. */
export function testHub(options: Options = {}): Hub & { clock: { now: number } } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "marketing-desk-test-"));
  const clock = { now: Date.parse("2026-12-23T12:00:00Z") };
  const hub = openHub(loadEnv({ DATA_DIR: dir, ...options.env }), {
    now: () => clock.now,
    allowPrivatePages: options.allowPrivatePages,
    fetch: options.fetch ?? (() => Promise.reject(new Error("This test must not use the network"))),
  });
  later(async () => {
    hub.db.close();
    // On Windows, a virus scanner may hold a new file for a moment.
    await fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 12, retryDelay: 50 });
  });
  return Object.assign(hub, { clock });
}

/** A complete app with one business. */
export function testApp(options: Options = {}): Ctx & { clock: { now: number } } {
  const hub = testHub(options);
  const ctx = openBusiness(hub, rows(hub)[0] ?? createBusiness(hub));
  later(() => ctx.db.close());
  return Object.assign(ctx, { clock: hub.clock });
}

export interface Call { url: URL; method: string; headers: Headers; body: unknown; json: any }

/** Answers requests from a list of rules, and remembers them. */
export function fakeFetch(answer: (call: Call) => unknown): { fetch: typeof fetch; calls: Call[] } {
  const calls: Call[] = [];
  return {
    calls,
    fetch: (async (input: string | URL, init: RequestInit = {}) => {
      const body = init.body;
      const call: Call = { url: new URL(input), method: init.method ?? "GET", headers: new Headers(init.headers), body, json: typeof body === "string" ? JSON.parse(body) : undefined };
      calls.push(call);
      const out = await answer(call);
      return out instanceof Response ? out : Response.json(out);
    }) as typeof fetch,
  };
}

export const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
