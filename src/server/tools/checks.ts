import { randomBytes } from "node:crypto";
import type { ToolCheck, ToolManifest, ToolPackage, ToolReport } from "../../shared/tools.ts";
import { isBuiltIn } from "../connectors/index.ts";
import { type Ctx, getSettings } from "../context.ts";
import { ToolData } from "./data.ts";
import { type Draft, Host, type MailLine, type Queued, visibleSettings, type WebAnswer, type WebRequest } from "./host.ts";
import { readAddress } from "./mailer.ts";
import { readBlocks, readInput } from "./package.ts";
import type { JobResult } from "./sandbox/protocol.ts";
import { runJobs, ToolError, type Work } from "./sandbox/run.ts";

/** Plays the outside world. Nothing leaves the app: emails, posts and web requests are only written down. */
class TestHost extends Host {
  #letters: (Queued & { status: MailLine["status"]; test: boolean })[] = [];
  #out = new Set<string>();
  #posts: Draft[] = [];
  #answers: { address: string; answer: Record<string, unknown> }[] = [];
  #requests: WebRequest[] = [];
  #ai: unknown[] = [];
  ran = new Set<string>();
  opened = new Set<string>();

  constructor(manifest: ToolManifest) {
    super(manifest, ToolData.copy(null, manifest.id, "live", randomBytes(8).toString("hex")));
    this.settings = Object.fromEntries(manifest.settings.flatMap((f) => (f.value ? [[f.key, f.value]] : [])));
  }

  override async answer(method: string, a: unknown[]): Promise<unknown> {
    switch (method) {
      case "test.begin": {
        const action = this.manifest.actions.find((x) => x.id === a[0]);
        if (!action) throw new ToolError(`tool.json has no action "${String(a[0])}".`);
        const input = readInput(action.input, a[1] as Record<string, unknown>);
        this.action = action;
        this.ran.add(action.id);
        return input;
      }
      case "test.setup": return void (this.setup = true);
      case "test.end":
        this.setup = false;
        this.action = null;
        return;
      case "test.blocks":
        this.opened.add(String(a[0]));
        return readBlocks(this.manifest, a[1]);
      case "test.settings":
        this.settings = { ...this.settings, ...Object.fromEntries(Object.entries(a[0] as object).map(([k, v]) => [k, String(v)])) };
        return visibleSettings(this.manifest, this.settings);
      case "test.emails": return this.#letters.map((l) => ({ to: l.to, name: l.name, subject: l.subject, text: l.text, campaign: l.campaign, status: l.status, test: l.test }));
      case "test.posts": return this.#posts;
      case "test.optOut": {
        const address = readAddress(a[0]);
        if (address) this.#out.add(address);
        for (const l of this.#letters) if (l.to === address && l.status === "waiting") l.status = "optedout";
        return;
      }
      case "test.deliver": for (const l of this.#letters) if (l.status === "waiting") l.status = "sent"; return;
      case "test.webAnswers": return void this.#answers.push({ address: String(a[0]), answer: (a[1] ?? {}) as Record<string, unknown> });
      case "test.webRequests": return this.#requests;
      case "test.aiAnswers": return void this.#ai.push(a[0]);
      case "test.advance": return;
      default: return super.answer(method, a);
    }
  }

  protected optedOut(address: string) { return this.#out.has(address); }
  protected optedOutList() { return [...this.#out]; }
  protected mail(campaign: string): MailLine[] { return this.#letters.filter((l) => !l.test && l.campaign === campaign).map((l) => ({ to: l.to, name: l.name, status: l.status, sentAt: null, error: null })); }
  protected async queue(letters: Queued[]) { this.#letters.push(...letters.map((l) => ({ ...l, status: "waiting" as const, test: false }))); }
  protected async test(letter: { subject: string; text: string }) {
    this.#letters.push({ ...letter, to: "owner@example.com", name: "", campaign: "", status: "sent", test: true });
    return "owner@example.com";
  }
  protected cancel(campaign: string) {
    const mine = this.#letters.filter((l) => l.campaign === campaign && l.status === "waiting");
    for (const l of mine) l.status = "cancelled";
    return mine.length;
  }
  protected posts() { return this.#posts.map((p, i) => ({ id: i + 1, ...p, status: "review", time: null, channels: p.channels.map((c) => ({ network: c.network, name: c.network, status: "idle", url: null })) })); }
  protected async draft(p: Draft) { return { id: this.#posts.push(p) }; }
  protected channels() { return [{ network: "mastodon", accountId: 1, name: "Test account", textLimit: 500 }]; }
  protected business() { return { name: "Lunch Corner", website: "https://lunch.example", summary: "A small soup and sandwich shop.", products: [{ name: "Tomato soup", description: "With basil", price: "6 €", url: "" }], audience: "Office workers", tone: "Friendly", avoid: "", facts: [], languages: ["English"], countries: [], colors: [], logo: "", contact: "" }; }
  protected async ai() {
    const next = this.#ai.length > 1 ? this.#ai.shift() : this.#ai[0];
    return next === undefined ? "Example text from the AI." : typeof next === "string" ? next : JSON.stringify(next);
  }
  protected async web(r: WebRequest): Promise<WebAnswer> {
    this.#requests.push(r);
    const found = this.#answers.findLast((x) => r.url.startsWith(x.address) || `${r.method} ${r.url}`.startsWith(x.address))?.answer;
    if (!found) throw new ToolError(`The test has no answer for ${r.method} ${r.url}. Add t.webAnswers("${r.method} ${r.url}", { json: {} }).`);
    const status = typeof found.status === "number" ? found.status : 200;
    if (status >= 400) throw new ToolError(`${new URL(r.url).host} rejected the request (${status}).`);
    return { status, json: found.json ?? null, text: typeof found.text === "string" ? found.text : JSON.stringify(found.json ?? null) };
  }
  /** A connector is started by the publisher, for a post the owner approved. */
  protected override changing(host: string) {
    if (this.manifest.kind !== "connector" || this.action) super.changing(host);
  }
}

export function explainFailure(r: JobResult): string {
  const line = r.kind === "bug" ? /(code|tests)\.js:(\d+)/.exec(r.stack ?? "") : null;
  return `${r.message || "The tool failed."}${line ? ` (${line[1]}.js, line ${line[2]})` : ""}`;
}

const USES: [keyof ToolManifest["permissions"], RegExp, string][] = [
  ["email", /\.email\b/, "email"], ["posts", /\.posts\b/, "posts"], ["business", /\.(business|ai)\b/, "the business profile"], ["ai", /\.ai\b/, "the AI model"], ["web", /\.web\b/, "web addresses"],
];

/**
 * Runs before a tool can be switched on, here and again on the server.
 * The checks find mistakes and dishonest tools early. What really protects the owner are the locked area and the rules in host.ts.
 */
export async function checkPackage(ctx: Ctx, p: ToolPackage, signal?: AbortSignal): Promise<ToolReport> {
  const hosts: TestHost[] = [];
  try {
    return await check(ctx, p, hosts, signal);
  } finally {
    for (const h of hosts) h.data.close();
  }
}

async function check(ctx: Ctx, p: ToolPackage, hosts: TestHost[], signal?: AbortSignal): Promise<ToolReport> {
  const m = p.manifest;
  const checks: ToolCheck[] = [];
  const add = (name: string, status: ToolCheck["status"], message: string) => void checks.push({ name, status, message });
  const report = (): ToolReport => ({ at: ctx.now(), ok: checks.every((c) => c.status !== "fail"), checks });

  if (m.kind === "recipe") {
    add("Complete", "pass", "The instructions and the access list are complete.");
    add("Safe by design", "pass", "A recipe contains no code. Posts it prepares, and anything other tools would send, wait for your approval.");
    return report();
  }
  if (m.connector && isBuiltIn(m.connector.network)) add("Complete", "fail", `The app already has a connection for “${m.connector.network}”.`);

  const context = () => ({ now: ctx.now(), timezone: getSettings(ctx).timezone, language: "en-GB", frozen: false, seed: randomBytes(16).toString("hex") });
  const host = () => {
    const h = new TestHost(m);
    hosts.push(h);
    return h;
  };
  const work = (h: TestHost, job: Work["job"]): Work => ({ job, context: context(), answer: (method, a) => h.answer(method, a) });
  const options = { code: p.code, tests: p.tests, signal, timeout: 20_000 };

  const [loaded] = await runJobs([work(host(), { kind: "load" })], options);
  if (!loaded!.ok) {
    add("Starts", "fail", explainFailure(loaded!));
    return report();
  }
  const shape = loaded!.value as { view: boolean; actions: string[]; sample: boolean; connector: { verify: boolean; publish: boolean; edit: boolean; remove: boolean }; tests: string[] };
  const missing = [
    ...m.actions.filter((a) => !shape.actions.includes(a.id)).map((a) => `code.js has no action “${a.id}”.`),
    ...(m.pages.length && !shape.view ? ["code.js has no view()."] : []),
    ...(m.kind === "connector" && !shape.connector.verify ? ["code.js has no connector.verify()."] : []),
    ...(m.kind === "connector" && !shape.connector.publish ? ["code.js has no connector.publish()."] : []),
    ...(m.connector?.changes ?? []).filter((x) => !shape.connector[x]).map((x) => `code.js has no connector.${x}(), but "changes" names it.`),
    ...(["edit", "remove"] as const).filter((x) => shape.connector[x] && !m.connector?.changes?.includes(x)).map((x) => `code.js has connector.${x}(). Add "${x}" to "changes" in the connector part of tool.json.`),
    ...(shape.tests.length ? [] : ["tests.js has no tests."]),
  ];
  if (missing.length) {
    add("Starts", "fail", missing.join(" "));
    return report();
  }
  add("Starts", "pass", "It starts in the locked area, without internet, files or keys.");

  const shown = host();
  const empty = host();
  const first = visibleSettings(m, shown.settings);
  const tabs = m.pages.filter((x) => !x.hidden);
  const jobs = [
    ...shape.tests.map((name) => ({ name, what: "test", w: work(host(), { kind: "test", settings: first, name }) })),
    ...tabs.map((x) => ({ name: x.title, what: "page", w: work(empty, { kind: "view", settings: first, page: x.id, params: {} }) })),
    ...(shape.sample ? [{ name: "", what: "sample", w: work(shown, { kind: "sample", settings: first }) }, ...tabs.map((x) => ({ name: `${x.title}, with invented data`, what: "page", w: work(shown, { kind: "view", settings: first, page: x.id, params: {} }) }))] : []),
  ];
  const sample = jobs.find((j) => j.what === "sample");
  if (sample) {
    const { answer } = sample.w;
    sample.w.answer = async (method, a) => {
      shown.setup = true;
      try {
        return await answer(method, a);
      } finally {
        shown.setup = false;
      }
    };
  }
  const results = await runJobs(jobs.map((j) => j.w), options);
  const bad = (what: string) => jobs.flatMap((j, i) => (j.what === what && !results[i]!.ok ? [`“${j.name}”: ${explainFailure(results[i]!)}`] : []));

  const tests = bad("test");
  add("Its own tests", tests.length ? "fail" : "pass", tests.length ? tests.join("\n") : `${shape.tests.length} of ${shape.tests.length} passed, with invented people and without sending anything.`);
  const pages = [...bad("page"), ...bad("sample")];
  jobs.forEach((j, i) => {
    if (j.what !== "page" || !results[i]!.ok) return;
    try {
      readBlocks(m, results[i]!.value);
    } catch (e) {
      pages.push(`“${j.name}”: ${(e as Error).message}`);
    }
  });
  const opened = new Set(hosts.flatMap((h) => [...h.opened]));
  for (const x of m.pages) if (x.hidden && !opened.has(x.id)) pages.push(`“${x.title}” is not opened in any test.`);
  if (m.pages.length) add("Pages", pages.length ? "fail" : "pass", pages.length ? pages.join("\n") : "Every page opens, empty and with data.");

  const ran = new Set(hosts.flatMap((h) => [...h.ran]));
  const untried = m.actions.filter((a) => !ran.has(a.id));
  const risky = untried.filter((a) => a.sends);
  if (m.actions.length) add("Every action was tried", risky.length ? "fail" : untried.length ? "warn" : "pass", untried.length ? `Not tested: ${untried.map((a) => a.title).join(", ")}.` : "The tests used every action at least once.");

  const refused = [...new Set(hosts.flatMap((h) => h.refusals))];
  add("Stays within its access", refused.length ? "fail" : "pass", refused.length ? `Blocked: ${refused.join(" ")}` : "It did nothing it did not ask for.");
  const web = m.permissions.web ?? [];
  const foreign = [...new Set([...p.code.matchAll(/https?:\/\/([a-z0-9][a-z0-9.-]*[a-z0-9])/gi)].map((x) => x[1]!.toLowerCase()))].filter((h) => !web.includes(h) && !/(^|\.)example(\.(com|org|net))?$/.test(h));
  if (foreign.length) add("Addresses in the code", "warn", `The code mentions ${foreign.slice(0, 5).join(", ")}. The tool cannot contact ${foreign.length === 1 ? "this address" : "these addresses"}.`);
  const unused = USES.filter(([k, use]) => (k === "web" ? web.length : m.permissions[k]) && !use.test(p.code)).map(([, , label]) => label);
  if (unused.length) add("Asks for too much", "warn", `It asks for access to ${unused.join(", ")} but does not seem to use it.`);
  return report();
}
