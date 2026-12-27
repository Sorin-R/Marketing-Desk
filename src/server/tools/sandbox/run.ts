import { type ChildProcess, fork } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { UserError } from "../../context.ts";
import type { Job, JobContext, JobResult, ToChild, ToParent } from "./protocol.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const MAX_AT_ONCE = 3;
const MAX_MESSAGE = 4_000_000;
const KEEP_SPARE_MS = 60_000;

/** The folders the locked process may read: its own code and the engine. Nothing with the owner's data. */
const readable = (() => {
  const require = createRequire(import.meta.url);
  const pack = (name: string) => {
    const file = require.resolve(name);
    const at = file.lastIndexOf(`node_modules${path.sep}`);
    return path.join(file.slice(0, at), "node_modules", ...name.split("/"));
  };
  return [here, path.join(path.resolve(here, "../../../.."), "package.json"), pack("quickjs-emscripten-core"), pack("@jitl/quickjs-wasmfile-release-sync"), pack("@jitl/quickjs-ffi-types")];
})();

/** An error whose message the tool may read. */
export class ToolError extends Error {}

export interface Work {
  job: Job;
  context: JobContext;
  /** Answers what the tool asks for. This is where every rule is enforced. */
  answer(method: string, args: unknown[]): Promise<unknown>;
}

export interface RunOptions {
  code: string;
  tests?: string;
  signal?: AbortSignal;
  /** Real time for one job, including waiting for the AI or the web. */
  timeout?: number;
}

let active = 0;
const queue: (() => void)[] = [];
const turn = async () => {
  if (active < MAX_AT_ONCE) active++;
  else await new Promise<void>((r) => queue.push(r));
};
/** Whoever waits takes over the place itself. Otherwise somebody new could get in between. */
const release = () => {
  const next = queue.shift();
  if (next) next();
  else active--;
};

interface Locked { child: ChildProcess; ready: Promise<void> }

function start(): Locked {
  const child = fork(path.join(here, "child.ts"), [], {
    execArgv: ["--permission", ...readable.map((p) => `--allow-fs-read=${p}`), "--max-old-space-size=128", "--no-warnings"],
    // Empty on purpose: the app's environment can hold secrets.
    env: process.platform === "win32" ? { SystemRoot: process.env.SystemRoot } : {},
    stdio: ["ignore", "ignore", "ignore", "ipc"],
    windowsHide: true,
  });
  const ready = new Promise<void>((resolve, reject) => {
    child.once("message", () => resolve());
    child.once("error", reject);
    child.once("exit", () => reject(new Error("The locked area for tools did not start.")));
  });
  ready.catch(() => undefined);
  return { child, ready };
}

/** One process waits in advance, so that opening a tool does not start with a pause. It never ran a tool before. */
let spare: (Locked & { timer: NodeJS.Timeout }) | null = null;
function take(): Locked {
  const mine = spare && spare.child.connected ? spare : null;
  if (spare) clearTimeout(spare.timer);
  spare = null;
  return mine ?? start();
}
function prepare(): void {
  if (spare) return;
  const next = start();
  const timer = setTimeout(() => {
    if (spare?.child === next.child) spare = null;
    next.child.kill("SIGKILL");
  }, KEEP_SPARE_MS);
  timer.unref();
  next.child.unref();
  next.child.channel?.unref();
  spare = { ...next, timer };
}

/** Runs jobs one after another, each in a fresh engine. */
export async function runJobs(work: Work[], o: RunOptions): Promise<JobResult[]> {
  const results: JobResult[] = [];
  // A job that hit a limit may have harmed the engine, so the jobs after it get a new process.
  while (results.length < work.length) results.push(...(await runSome(work.slice(results.length), o)));
  return results;
}

async function runSome(work: Work[], o: RunOptions): Promise<JobResult[]> {
  await turn();
  const { child, ready } = take();
  child.ref();
  child.channel?.ref();
  const results: JobResult[] = [];
  let timer: NodeJS.Timeout | undefined;
  let giveUp: (() => void) | undefined;
  try {
    await ready;
    await new Promise<void>((resolve, reject) => {
      const send = (m: ToChild) => void (child.connected && child.send(m, () => undefined));
      const next = () => {
        const w = work[results.length];
        if (!w) return resolve();
        timer = setTimeout(() => {
          // A tool that hangs is not asked to stop. It is ended.
          results.push({ ok: false, kind: "limit", message: "The tool took too long and was stopped." });
          resolve();
        }, o.timeout ?? 60_000);
        send({ type: "run", code: o.code, tests: w.job.kind === "test" || w.job.kind === "load" ? (o.tests ?? "") : "", job: w.job, context: w.context });
      };
      giveUp = () => reject(new UserError("Stopped."));
      if (o.signal?.aborted) return giveUp();
      o.signal?.addEventListener("abort", giveUp, { once: true });
      child.on("message", (m: ToParent) => {
        if (m.type === "done") {
          clearTimeout(timer);
          results.push(m.result);
          return m.result.kind === "limit" ? resolve() : next();
        }
        if (m.type !== "call") return;
        const back = (ok: boolean, value: string) => send({ type: "reply", id: m.id, ok, value });
        const w = work[results.length];
        if (!w) return;
        if (m.args.length > MAX_MESSAGE) return back(false, "This is too much data at once.");
        void (async () => {
          try {
            const value = await w.answer(m.method, JSON.parse(m.args) as unknown[]);
            back(true, value === undefined ? "" : JSON.stringify(value));
          } catch (e) {
            const known = e instanceof ToolError || e instanceof UserError;
            if (!known) console.error(`Tool call ${m.method}:`, e);
            back(false, known ? (e as Error).message : "The app could not do this.");
          }
        })();
      });
      child.on("error", reject);
      child.on("exit", () => {
        results.push({ ok: false, kind: "limit", message: "The tool stopped suddenly. It may have used too much memory." });
        resolve();
      });
      next();
    });
  } finally {
    clearTimeout(timer);
    if (giveUp) o.signal?.removeEventListener("abort", giveUp);
    child.removeAllListeners();
    child.on("error", () => undefined);
    child.kill("SIGKILL");
    release();
    prepare();
  }
  return results;
}
