/**
 * The locked process in which tools run. Two walls stand around a tool:
 * 1. QuickJS, a small JavaScript engine that knows no files, network, clock or processes.
 * 2. This process, which Node.js starts with an empty environment and without the right to write files or start programs.
 * Whatever the tool wants is sent to the app as a message, and the app decides.
 */
import fs from "node:fs";
import { createHash } from "node:crypto";
import variant from "@jitl/quickjs-wasmfile-release-sync";
import { newQuickJSWASMModuleFromVariant, type QuickJSDeferredPromise, type QuickJSHandle } from "quickjs-emscripten-core";
import type { Job, JobContext, JobResult, ToChild, ToParent } from "./protocol.ts";

const MEMORY = 64 * 1024 * 1024;
const CPU_MS = 5_000;
const MAX_CALLS = 20_000;

const prelude = fs.readFileSync(new URL("./prelude.js", import.meta.url), "utf8");
const engine = await newQuickJSWASMModuleFromVariant(variant as never);
const post = (m: ToParent) => void process.send!(m);

const waiting = new Map<number, (ok: boolean, value: string) => void>();
let nextCall = 0;

const localParts = (ms: number, zone: string) => new Intl.DateTimeFormat("sv-SE", { timeZone: zone, dateStyle: "short", timeStyle: "short" }).format(ms).replace(" ", "T");

function execute(code: string, tests: string, job: Job, context: JobContext): Promise<JobResult> {
  const runtime = engine.newRuntime();
  runtime.setMemoryLimit(MEMORY);
  runtime.setMaxStackSize(160 * 1024); // small enough that the tool meets this limit before the engine itself does
  const vm = runtime.newContext();
  const started = Date.now();
  let offset = 0;
  let used = 0;
  let entered = 0;
  let late = false;
  let over = false;
  let calls = 0;
  let ids = 0;
  const logs: string[] = [];
  runtime.setInterruptHandler(() => (late ||= used + (performance.now() - entered) > CPU_MS));
  const inside = <T>(work: () => T): T => {
    entered = performance.now();
    try {
      return work();
    } finally {
      used += performance.now() - entered;
    }
  };
  // A confirmed run sees the same clock as its preview, so it does exactly the same.
  const clock = () => context.now + offset + (context.frozen ? 0 : Date.now() - started);

  return new Promise((resolve) => {
    const mine = new Set<number>();
    const finish = (r: JobResult) => {
      if (over) return;
      over = true;
      for (const id of mine) waiting.delete(id);
      resolve({ ...r, logs });
      // The engine is not taken apart: the process ends, or the next job gets a new one.
    };
    const stuck = () => finish({ ok: false, kind: "limit", message: late ? "The tool needed too much computing time and was stopped." : "The tool stopped without an answer. It may have used too much memory." });
    const pump = () => {
      if (over) return;
      const r = inside(() => runtime.executePendingJobs());
      if (late || r.error) stuck();
    };

    const sync: Record<string, (...a: any[]) => unknown> = {
      now: clock,
      timezone: () => context.timezone,
      today: () => localParts(clock(), context.timezone).slice(0, 10),
      format: (ms: number, style: string) => {
        const o: Intl.DateTimeFormatOptions = style === "date" ? { dateStyle: "medium" } : style === "time" ? { timeStyle: "short" } : { dateStyle: "medium", timeStyle: "short" };
        return Number.isFinite(ms) ? new Intl.DateTimeFormat(context.language, { ...o, timeZone: context.timezone }).format(ms) : "";
      },
      time: (local: string) => {
        const wall = Date.parse(`${local}Z`);
        if (!Number.isFinite(wall)) return null;
        let utc = wall;
        for (let i = 0; i < 3; i++) utc = wall - (Date.parse(`${localParts(utc, context.timezone)}Z`) - Math.floor(utc / 60_000) * 60_000);
        return utc;
      },
      id: () => createHash("sha256").update(`${context.seed}/${ids++}`).digest("hex").slice(0, 16),
      // A secret is only a mark here, so the app has to do the encoding once the real value is in place.
      base64: (t: string) => (t.includes("{{") ? `{{base64|${encodeURIComponent(t)}}}` : Buffer.from(t, "utf8").toString("base64")),
      advance: (ms: number) => {
        if (job.kind === "test") offset += ms;
      },
    };

    const scope: QuickJSHandle[] = [];
    const keep = <T extends QuickJSHandle>(h: T): T => (scope.push(h), h);
    const problem = (h: QuickJSHandle, file: string): JobResult => {
      const e = vm.dump(h) as { name?: string; message?: string; stack?: string } | string;
      if (late) return { ok: false, kind: "limit", message: "The tool needed too much computing time and was stopped." };
      // Without memory the engine cannot even describe the error.
      if (e === null || (typeof e === "object" && e.message === "out of memory")) return { ok: false, kind: "limit", message: "The tool used too much memory and was stopped." };
      return typeof e === "object" && e.name === "InternalError" && e.message?.includes("stack") ? { ok: false, kind: "limit", message: "The tool called itself too many times and was stopped." }
        : { ok: false, kind: "bug", message: `${file}: ${typeof e === "string" ? e : `${e.name ?? "Error"}: ${e.message ?? ""}`}`, stack: typeof e === "string" ? "" : e.stack };
    };

    const callHost = vm.newFunction("__call", (m, a) => {
      const id = nextCall++;
      const deferred: QuickJSDeferredPromise = vm.newPromise();
      if (++calls > MAX_CALLS) {
        const e = vm.newError("The tool asked the app for too many things.");
        deferred.reject(e);
      } else {
        mine.add(id);
        waiting.set(id, (ok, value) => {
          if (over) return;
          mine.delete(id);
          inside(() => {
            if (ok) vm.newString(value).consume((s) => deferred.resolve(s));
            else vm.newError({ name: "AppError", message: value }).consume((s) => deferred.reject(s));
          });
          pump();
        });
        post({ type: "call", id, method: vm.getString(m), args: vm.getString(a) });
      }
      return deferred.handle;
    });
    const callSync = vm.newFunction("__sync", (m, a) => {
      const f = sync[vm.getString(m)];
      return vm.newString(JSON.stringify(f ? (f(...(JSON.parse(vm.getString(a)) as unknown[])) ?? null) : null));
    });
    const log = vm.newFunction("log", (...args) => {
      if (logs.length < 50) logs.push(args.map((a) => { const v = vm.dump(a) as unknown; return typeof v === "string" ? v : JSON.stringify(v); }).join(" ").slice(0, 500));
    });
    const math = seeded(parseInt(createHash("sha256").update(context.seed).digest("hex").slice(0, 8), 16));
    const random = vm.newFunction("random", () => vm.newNumber(math()));
    const date = vm.newFunction("now", () => vm.newNumber(clock()));

    vm.setProp(vm.global, "__call", callHost);
    vm.setProp(vm.global, "__sync", callSync);
    const console_ = vm.newObject();
    for (const k of ["log", "info", "warn", "error"]) vm.setProp(console_, k, log);
    vm.setProp(vm.global, "console", console_);
    vm.getProp(vm.global, "Math").consume((h) => vm.setProp(h, "random", random));
    vm.getProp(vm.global, "Date").consume((h) => vm.setProp(h, "now", date));

    const load = (text: string, file: string, module: boolean): QuickJSHandle | JobResult => {
      const r = inside(() => vm.evalCode(text, file, { type: module ? "module" : "global" }));
      if (r.error) return problem(r.error, file);
      if (!module) return keep(r.value);
      // A module that waits at its top level is not allowed: it answers with a promise instead of its exports.
      const value = vm.getProp(r.value, "default");
      if (vm.typeof(value) !== "object") return { ok: false, kind: "bug", message: `${file} must start with: export default {` };
      return keep(value);
    };
    const start = load(prelude, "app", false);
    if ("ok" in start) return finish(start);
    const tool = load(code, "code.js", true);
    if ("ok" in tool) return finish(tool);
    const suite = tests ? load(tests, "tests.js", true) : vm.undefined;
    if ("ok" in suite) return finish(suite);

    const r = inside(() => vm.newString(JSON.stringify(job)).consume((j) => vm.callFunction(start, vm.undefined, tool, suite, j)));
    if (r.error) return finish(problem(r.error, "code.js"));
    const answer = vm.resolvePromise(r.value);
    void answer.then((a) => {
      if (a.error) return finish(problem(a.error, "code.js"));
      finish(JSON.parse(vm.getString(a.value)) as JobResult);
    });
    pump();
    if (late) stuck();
  });
}

/** A simple repeatable random number source. */
function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

process.on("message", (m: ToChild) => {
  if (m.type === "reply") {
    const f = waiting.get(m.id);
    waiting.delete(m.id);
    f?.(m.ok, m.value);
    return;
  }
  execute(m.code, m.tests, m.job, m.context).then(
    (result) => post({ type: "done", result }),
    (e: unknown) => post({ type: "done", result: { ok: false, kind: "limit", message: `The tool could not run: ${(e as Error).message}` } }),
  );
});
process.on("disconnect", () => process.exit(0));
post({ type: "ready" });
