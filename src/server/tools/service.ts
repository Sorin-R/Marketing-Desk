import { randomBytes } from "node:crypto";
import {
  describeAccess, newAccess, type ToolAction, type ToolActionResult, type ToolBlock, type ToolDetail, type ToolManifest, type ToolOptions, type ToolPackage, type ToolPreview, type ToolReport,
  type ToolRequestView, type ToolRunView, type ToolSchedule, type ToolStatus, type ToolSummary,
} from "../../shared/tools.ts";
import type { Network } from "../../shared/networks.ts";
import { network, WORLDWIDE } from "../../shared/networks.ts";
import { siteUrl } from "../connectors/http.ts";
import type { Connector } from "../connectors/types.ts";
import { audit, type Ctx, getSettings, UserError } from "../context.ts";
import { asleep } from "../place.ts";
import { all, one, run, transaction } from "../db.ts";
import type { Llm } from "../llm/service.ts";
import { checkPackage, explainFailure } from "./checks.ts";
import { toolConnector } from "./connectors.ts";
import { clearSpace, putRow, allRows, type Space, ToolData } from "./data.ts";
import { LiveHost, type Recorded, visibleSettings } from "./host.ts";
import { DAILY, hasStopLink, mailAccount, Mailer } from "./mailer.ts";
import { packageHash, readBlocks, readInput } from "./package.ts";
import type { JobResult } from "./sandbox/protocol.ts";
import { runJobs } from "./sandbox/run.ts";
import { nextRun } from "./schedule.ts";

interface ToolRow {
  id: string; status: ToolStatus; version: number | null; draft: number | null; access: string; settings: string | null; options: string; next_runs: string;
  trial_ready: number; server_hash: string | null; mail_problem: string | null; created_at: number; updated_at: number;
}
interface VersionRow { tool_id: string; version: number; manifest: string; code: string; tests: string; hash: string; note: string; origin: string; report: string | null; approved_at: number | null; created_at: number }
interface RequestRow {
  id: number; tool_id: string; version: number; space: Space; action: string; input: string; preview: string; answers: string; seed: string; clock: number;
  source: ToolRequestView["source"]; state: ToolRequestView["state"]; result: string | null; created_at: number;
}
type Source = "user" | "assistant" | "schedule";

/** Lets a recipe use the chat agent. */
export interface RecipeRunner {
  runRecipe(title: string, instructions: string, may: ToolManifest["permissions"]): number;
}

const EVERY = 20_000;
const OFF: Record<Exclude<ToolStatus, "on">, string> = {
  draft: "This tool is not switched on yet. Try it and press Keep first.", off: "This tool is switched off.", moved: "This tool now works on your server. Open it there.",
};

export class Tools {
  #ctx: Ctx;
  #llm: Llm;
  #timer: NodeJS.Timeout | null = null;
  #locks = new Map<string, Promise<unknown>>();
  #active = new Set<Promise<unknown>>();
  #connectors: Map<string, Connector> | null = null;
  readonly mailer: Mailer;
  recipes: RecipeRunner | null = null;

  constructor(ctx: Ctx, llm: Llm) {
    this.#ctx = ctx;
    this.#llm = llm;
    this.mailer = new Mailer(ctx);
    ctx.tools = this;
  }

  start(): void {
    run(this.#ctx.db, "UPDATE tool_requests SET state = 'failed', result = 'The app stopped while this was running. Please check whether it was sent.' WHERE state = 'running'");
    this.mailer.start();
    this.#timer = setInterval(() => void this.tick(), EVERY);
    void this.tick();
  }

  async stop(): Promise<void> {
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = null;
    await this.mailer.stop();
    await Promise.allSettled([...this.#active]);
  }

  idle = (): Promise<unknown> => Promise.allSettled([this.mailer.idle(), ...this.#active]);

  /* Reading */

  #row(id: string): ToolRow {
    const t = one<ToolRow>(this.#ctx.db, "SELECT * FROM tools WHERE id = ?", id);
    if (!t) throw new UserError("This tool no longer exists.", 404);
    return t;
  }
  #version(id: string, version: number | null): VersionRow {
    const v = version === null ? undefined : one<VersionRow>(this.#ctx.db, "SELECT * FROM tool_versions WHERE tool_id = ? AND version = ?", id, version);
    if (!v) throw new UserError("This version no longer exists.", 404);
    return v;
  }
  #manifest = (v: VersionRow) => JSON.parse(v.manifest) as ToolManifest;
  #settings = (t: ToolRow) => (t.settings ? this.#ctx.vault.decryptJson<Record<string, string>>(t.settings) : {});
  #options = (t: ToolRow): ToolOptions => ({ dailyEmails: DAILY, schedules: {}, ...(JSON.parse(t.options) as Partial<ToolOptions>) });
  #pick(t: ToolRow, trial: boolean): VersionRow {
    return this.#version(t.id, trial ? (t.draft ?? t.version) : t.version);
  }

  exists = (id: string): boolean => one(this.#ctx.db, "SELECT 1 FROM tools WHERE id = ?", id) !== undefined;

  #needs(t: ToolRow, m: ToolManifest): string[] {
    const s = this.#settings(t);
    const list = m.kind === "connector" ? [] : m.settings.filter((f) => f.required && !(s[f.key] ?? f.value)).map((f) => `Fill in “${f.label}” in the tool's settings.`);
    if (m.permissions.email && !mailAccount(this.#ctx, this.#options(t).emailAccountId)) list.push("Connect your mail account: open Channels and choose Email.");
    if ((m.permissions.ai || m.kind === "recipe") && !Object.keys(getSettings(this.#ctx).roles).length) list.push("Add an AI model in Settings.");
    if (m.kind === "connector" && t.status === "on" && !one(this.#ctx.db, "SELECT 1 FROM accounts WHERE network = ?", m.connector!.network)) list.push(`Connect your account: open Channels and choose ${m.connector!.name}.`);
    return list;
  }

  #summary(t: ToolRow): ToolSummary {
    const m = this.#manifest(this.#version(t.id, t.version ?? t.draft));
    const report = t.draft === null ? null : this.#version(t.id, t.draft).report;
    return { id: t.id, name: m.name, description: m.description, kind: m.kind, status: t.status, version: t.version, draft: t.draft, blocked: !!report && !(JSON.parse(report) as ToolReport).ok, needs: t.status === "moved" ? [] : this.#needs(t, m) };
  }

  list(): ToolSummary[] {
    return all<ToolRow>(this.#ctx.db, "SELECT * FROM tools ORDER BY created_at, id").map((t) => this.#summary(t));
  }

  detail(id: string): ToolDetail {
    const t = this.#row(id);
    const draft = t.draft === null ? null : this.#version(id, t.draft);
    const current = this.#version(id, t.version ?? t.draft);
    const manifest = this.#manifest(current);
    const draftManifest = draft && this.#manifest(draft);
    const s = this.#settings(t);
    const fields = [...manifest.settings, ...(draftManifest?.settings ?? [])];
    const secret = new Set(fields.filter((f) => f.type === "secret").map((f) => f.key));
    const next = JSON.parse(t.next_runs) as Record<string, number>;
    const waiting = one<{ n: number }>(this.#ctx.db, "SELECT COUNT(*) n FROM tool_mail WHERE tool_id = ? AND space = 'live' AND status IN ('waiting', 'sending')", id)!.n;
    return {
      ...this.#summary(t), manifest, draftManifest, draftReport: draft?.report ? (JSON.parse(draft.report) as ToolReport) : null,
      newAccess: draftManifest ? newAccess(draftManifest, JSON.parse(t.access) as string[]) : [],
      versions: all<VersionRow>(this.#ctx.db, "SELECT * FROM tool_versions WHERE tool_id = ? ORDER BY version DESC", id).map((v) => ({ version: v.version, note: v.note, createdAt: v.created_at, approved: v.approved_at !== null, origin: v.origin, report: v.report ? (JSON.parse(v.report) as ToolReport) : null })),
      options: this.#options(t),
      settings: Object.fromEntries(Object.entries(s).map(([k, v]) => [k, secret.has(k) ? (v ? "saved" : "") : v])),
      schedules: this.#schedules(t, manifest).map(({ key, s: x, on, askFirst }) => ({ ...x, key, on, askFirst, sends: !!manifest.actions.find((a) => a.id === x.action)?.sends, nextAt: on && t.status === "on" ? (next[key] ?? null) : null })),
      mail: manifest.permissions.email ? { waiting, problem: waiting ? t.mail_problem : null } : null,
      onServer: t.server_hash === null ? null : { behind: t.server_hash !== current.hash },
    };
  }

  source(id: string, draft = true): ToolPackage & { version: number; hash: string } {
    const v = this.#pick(this.#row(id), draft);
    return { manifest: this.#manifest(v), code: v.code, tests: v.tests, version: v.version, hash: v.hash };
  }

  runs(id: string): ToolRunView[] {
    return all<ToolRunView>(this.#ctx.db, "SELECT id, at, action, source, status, message FROM tool_runs WHERE tool_id = ? ORDER BY id DESC LIMIT 100", id);
  }

  /* Building */

  /** Saves a new version next to the one in use, and tests it. The one in use keeps working. */
  async saveDraft(p: ToolPackage, note: string, origin: string, change: boolean, signal?: AbortSignal): Promise<ToolReport> {
    const id = p.manifest.id;
    const old = one<ToolRow>(this.#ctx.db, "SELECT * FROM tools WHERE id = ?", id);
    if (old && !change) throw new UserError(`There is already a tool with the id "${id}". Choose another id, or change that tool.`, 409);
    if (!old && change) throw new UserError(`There is no tool with the id "${id}".`, 404);
    if (old && this.#manifest(this.#version(id, old.version ?? old.draft)).kind !== p.manifest.kind) throw new UserError("The kind of a tool cannot change. Make a new tool instead.");
    const report = await checkPackage(this.#ctx, p, signal);
    transaction(this.#ctx.db, () => {
      const now = this.#ctx.now();
      if (!old) run(this.#ctx.db, "INSERT INTO tools (id, created_at, updated_at) VALUES (?, ?, ?)", id, now, now);
      const t = this.#row(id);
      if (t.draft !== null) run(this.#ctx.db, "DELETE FROM tool_versions WHERE tool_id = ? AND version = ? AND approved_at IS NULL", id, t.draft);
      const version = (one<{ v: number | null }>(this.#ctx.db, "SELECT MAX(version) v FROM tool_versions WHERE tool_id = ?", id)!.v ?? 0) + 1;
      run(
        this.#ctx.db, "INSERT INTO tool_versions (tool_id, version, manifest, code, tests, hash, note, origin, report, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        id, version, JSON.stringify(p.manifest), p.code, p.tests, packageHash(p), note.slice(0, 500), origin, JSON.stringify(report), now,
      );
      run(this.#ctx.db, "UPDATE tools SET draft = ?, trial_ready = 0, updated_at = ? WHERE id = ?", version, now, id);
      this.#declineWaiting(id, "trial");
      audit(this.#ctx, origin === "chat" ? "agent" : "user", origin === "chat" ? "tool.built" : "tool.added", { id, version, ok: report.ok });
    });
    return report;
  }

  async recheck(id: string): Promise<ToolReport> {
    const t = this.#row(id);
    const v = this.#pick(t, true);
    const report = await checkPackage(this.#ctx, { manifest: this.#manifest(v), code: v.code, tests: v.tests });
    run(this.#ctx.db, "UPDATE tool_versions SET report = ? WHERE tool_id = ? AND version = ?", JSON.stringify(report), id, v.version);
    return report;
  }

  /**
   * Only the signed-in person reaches this. The AI has no tool for it.
   * `access` is the list the person saw. If the tool asks for anything else, they have to look again.
   */
  keep(id: string, version: number, access: string[]): void {
    const t = this.#row(id);
    if (t.draft === null || t.draft !== version) throw new UserError("This version was changed in the meantime. Please look at it again.", 409);
    const v = this.#version(id, version);
    const m = this.#manifest(v);
    if (JSON.stringify(describeAccess(m)) !== JSON.stringify(access)) throw new UserError("The access list changed. Please look at it again.", 409);
    if (!(v.report && (JSON.parse(v.report) as ToolReport).ok)) throw new UserError("This version did not pass its checks, so it cannot be used. Ask the chat to repair it.", 409);
    transaction(this.#ctx.db, () => {
      this.#switch(t, v, "user");
      clearSpace(this.#ctx.db, id, "trial");
      run(this.#ctx.db, "UPDATE tools SET draft = NULL, trial_ready = 0 WHERE id = ?", id);
      this.#declineWaiting(id, "trial");
    });
  }

  #switch(t: ToolRow, v: VersionRow, actor: string): void {
    const m = this.#manifest(v);
    const now = this.#ctx.now();
    run(this.#ctx.db, "UPDATE tool_versions SET approved_at = COALESCE(approved_at, ?) WHERE tool_id = ? AND version = ?", now, t.id, v.version);
    // A tool that works on the server stays there. The new version is sent to it as a separate step.
    const status: ToolStatus = t.status === "moved" ? "moved" : "on";
    run(this.#ctx.db, "UPDATE tools SET status = ?, version = ?, access = ?, updated_at = ? WHERE id = ?", status, v.version, JSON.stringify(describeAccess(m)), now, t.id);
    this.#declineWaiting(t.id, "live");
    this.#plan(t.id);
    this.#connectors = null;
    audit(this.#ctx, actor, "tool.switched", { id: t.id, version: v.version });
  }

  /** Back to an earlier version that the owner had approved. */
  rollback(id: string, version: number): void {
    const t = this.#row(id);
    const v = this.#version(id, version);
    if (v.approved_at === null || version === t.version) throw new UserError("Choose an earlier version that was in use.");
    transaction(this.#ctx.db, () => this.#switch(t, v, "user"));
  }

  dropDraft(id: string): void {
    const t = this.#row(id);
    if (t.draft === null) return;
    if (t.version === null) return this.remove(id);
    transaction(this.#ctx.db, () => {
      run(this.#ctx.db, "DELETE FROM tool_versions WHERE tool_id = ? AND version = ? AND approved_at IS NULL", id, t.draft);
      run(this.#ctx.db, "UPDATE tools SET draft = NULL, trial_ready = 0 WHERE id = ?", id);
      clearSpace(this.#ctx.db, id, "trial");
      this.#declineWaiting(id, "trial");
    });
  }

  remove(id: string): void {
    const t = this.#row(id);
    const m = this.#manifest(this.#version(id, t.version ?? t.draft));
    if (m.connector && t.version !== null && one(this.#ctx.db, "SELECT 1 FROM accounts WHERE network = ?", m.connector.network)) throw new UserError(`Disconnect your ${m.connector.name} account in Channels first.`, 409);
    transaction(this.#ctx.db, () => {
      // The links in letters that people already have must go on working.
      if (hasStopLink(this.#ctx)) run(this.#ctx.db, "INSERT OR IGNORE INTO stop_links (token, address) SELECT token, address FROM tool_mail WHERE tool_id = ? AND space = 'live' AND status IN ('sent', 'unknown', 'sending')", id);
      run(this.#ctx.db, "DELETE FROM tools WHERE id = ?", id);
    });
    this.#connectors = null;
    audit(this.#ctx, "user", "tool.deleted", { id });
  }

  setStatus(id: string, status: "on" | "off" | "moved", actor = "user"): void {
    const t = this.#row(id);
    if (t.version === null) throw new UserError(OFF.draft, 409);
    run(this.#ctx.db, "UPDATE tools SET status = ?, updated_at = ? WHERE id = ?", status, this.#ctx.now(), id);
    if (status === "on") this.#plan(id);
    else this.#declineWaiting(id, "live");
    this.#connectors = null;
    if (t.status !== status) audit(this.#ctx, actor, `tool.${status}`, { id });
  }

  saveSettings(id: string, input: Record<string, string | boolean | null>): void {
    const t = this.#row(id);
    const fields = [...this.#manifest(this.#version(id, t.draft ?? t.version)).settings];
    const next = this.#settings(t);
    for (const f of fields) {
      const v = input[f.key];
      if (v === undefined || (f.type === "secret" && v === "")) continue;
      if (v === null) {
        delete next[f.key];
        continue;
      }
      const text = f.type === "checkbox" ? (v === true || v === "true" ? "true" : "") : String(v).trim();
      if (f.type === "url" && text) {
        try {
          siteUrl(text);
        } catch (e) {
          throw new UserError(`${f.label}: ${(e as Error).message}`);
        }
      }
      if (f.type === "number" && text && !Number.isFinite(Number(text))) throw new UserError(`${f.label} must be a number.`);
      next[f.key] = text;
    }
    run(this.#ctx.db, "UPDATE tools SET settings = ?, updated_at = ? WHERE id = ?", this.#ctx.vault.encryptJson(next), this.#ctx.now(), id);
  }

  saveOptions(id: string, change: Partial<ToolOptions>): void {
    const t = this.#row(id);
    const before = this.#options(t);
    run(this.#ctx.db, "UPDATE tools SET options = ? WHERE id = ?", JSON.stringify({ ...before, ...change, schedules: { ...before.schedules, ...change.schedules } }), id);
    if (change.schedules) this.#plan(id);
    if (Object.values(change.schedules ?? {}).some((s) => s.askFirst === false)) audit(this.#ctx, "user", "tool.unattended", { id });
  }

  /* Using */

  /** Actions of one tool run one after another, so that two of them never overwrite each other's data. */
  #lock<T>(id: string, work: () => Promise<T>): Promise<T> {
    const mine = (this.#locks.get(id) ?? Promise.resolve()).catch(() => undefined).then(work);
    this.#locks.set(id, mine);
    this.#active.add(mine);
    void mine.catch(() => undefined).finally(() => {
      this.#active.delete(mine);
      if (this.#locks.get(id) === mine) this.#locks.delete(id);
    });
    return mine;
  }

  async #execute(o: { t: ToolRow; v: VersionRow; space: Space; action: ToolAction | null; setup?: boolean; job: Parameters<typeof runJobs>[0][0]["job"]; preview: boolean; approved: ToolPreview | null; answers: Recorded[]; seed: string; clock: number; frozen: boolean }): Promise<{ result: JobResult; host: LiveHost }> {
    const manifest = this.#manifest(o.v);
    const data = o.action || o.setup ? ToolData.copy(this.#ctx.db, o.t.id, o.space, o.seed) : ToolData.reader(this.#ctx.db, o.t.id, o.space);
    const host = new LiveHost({ ctx: this.#ctx, llm: this.#llm, manifest, toolId: o.t.id, space: o.space, data, settings: this.#withDefaults(manifest, this.#settings(o.t)), options: this.#options(o.t), preview: o.preview, approved: o.approved, answers: o.answers });
    host.action = o.action;
    host.setup = !!o.setup;
    try {
      const [result] = await runJobs(
        [{ job: o.job, context: { now: o.clock, timezone: getSettings(this.#ctx).timezone, language: "en-GB", frozen: o.frozen, seed: o.seed }, answer: (method, a) => host.answer(method, a) }],
        { code: o.v.code, timeout: 180_000 },
      );
      if (!host.partial) await host.finish(result!.ok);
      return { result: result!, host };
    } finally {
      data.close();
    }
  }
  #withDefaults = (m: ToolManifest, s: Record<string, string>) => Object.fromEntries(m.settings.map((f) => [f.key, s[f.key] ?? f.value ?? ""]));
  #visible = (t: ToolRow, m: ToolManifest) => visibleSettings(m, this.#settings(t));

  /** Before the first try: invented data for a new tool, a copy of the real data for a new version. */
  async #prepareTrial(t: ToolRow, v: VersionRow): Promise<void> {
    if (one<{ r: number }>(this.#ctx.db, "SELECT trial_ready r FROM tools WHERE id = ?", t.id)!.r) return;
    transaction(this.#ctx.db, () => {
      clearSpace(this.#ctx.db, t.id, "trial");
      if (t.version !== null) for (const r of allRows(this.#ctx.db, t.id, "live")) putRow(this.#ctx.db, t.id, "trial", r);
      run(this.#ctx.db, "UPDATE tools SET trial_ready = 1 WHERE id = ?", t.id);
    });
    if (t.version === null) await this.#execute({ t, v, space: "trial", action: null, setup: true, job: { kind: "sample", settings: this.#visible(t, this.#manifest(v)) }, preview: false, approved: null, answers: [], seed: randomBytes(16).toString("hex"), clock: this.#ctx.now(), frozen: false });
  }

  async view(id: string, page: string, params: Record<string, unknown>, trial: boolean): Promise<ToolBlock[]> {
    const t = this.#row(id);
    if (!trial && t.status !== "on") throw new UserError(OFF[t.status], 409);
    const v = this.#pick(t, trial);
    const m = this.#manifest(v);
    if (!m.pages.some((p) => p.id === page)) throw new UserError("This page does not exist.", 404);
    if (trial) await this.#lock(id, () => this.#prepareTrial(t, v));
    const { result } = await this.#execute({ t, v, space: trial ? "trial" : "live", action: null, job: { kind: "view", settings: this.#visible(t, m), page, params }, preview: false, approved: null, answers: [], seed: randomBytes(16).toString("hex"), clock: this.#ctx.now(), frozen: false });
    if (!result.ok) throw new UserError(this.#problem(result));
    try {
      return readBlocks(m, result.value);
    } catch (e) {
      throw new UserError((e as Error).message);
    }
  }

  #problem(r: JobResult): string {
    return r.kind === "bug" ? `The tool has a mistake: ${explainFailure(r)} Ask the chat to repair it.` : explainFailure(r);
  }

  #note(id: string, action: string, source: Source, status: ToolRunView["status"], message: string): void {
    run(this.#ctx.db, "INSERT INTO tool_runs (tool_id, at, action, source, status, message) VALUES (?, ?, ?, ?, ?, ?)", id, this.#ctx.now(), action, source, status, message.slice(0, 1000));
    run(this.#ctx.db, "DELETE FROM tool_runs WHERE tool_id = ? AND id NOT IN (SELECT id FROM tool_runs WHERE tool_id = ? ORDER BY id DESC LIMIT 500)", id, id);
  }

  /** Runs an action. When something would leave the app, it stops and asks first. */
  async run(id: string, actionId: string, input: Record<string, unknown>, source: Source, trial = false): Promise<ToolActionResult> {
    const t = this.#row(id);
    if (!trial && t.status !== "on") throw new UserError(OFF[t.status], 409);
    const v = this.#pick(t, trial);
    const m = this.#manifest(v);
    const action = m.actions.find((a) => a.id === actionId);
    if (!action) throw new UserError("This action does not exist.", 404);
    if (m.kind === "recipe") {
      if (!this.recipes) throw new UserError("Recipes cannot run here.");
      const chat = this.recipes.runRecipe(m.name, m.recipe!.instructions, m.permissions);
      this.#note(id, action.title, source, "done", "The assistant worked on it in a chat.");
      return { state: "done", message: "The assistant is working on it.", chat };
    }
    const clean = readInput(action.input, input);
    const ask = action.sends && !(source === "schedule" && this.#unattended(t, m, actionId));
    return this.#lock(id, async () => {
      if (trial) await this.#prepareTrial(t, v);
      const seed = randomBytes(16).toString("hex");
      const clock = this.#ctx.now();
      const space: Space = trial ? "trial" : "live";
      const job = { kind: "action" as const, settings: this.#visible(t, m), action: actionId, input: clean };
      const base = { t, v, space, action, job, seed, clock };
      let answers: Recorded[] = [];
      let approved: ToolPreview | null = null;
      if (ask) {
        const p = await this.#execute({ ...base, preview: true, approved: null, answers: [], frozen: true });
        if (!p.result.ok && !p.host.partial) return this.#fail(id, action, source, p.result);
        approved = { effects: p.host.effects, message: messageOf(p.result).message, partial: p.host.partial };
        answers = p.host.answers;
        if (approved.effects.length) {
          // Only the newest request of a schedule waits. Two mailings by mistake are worse than one that was replaced.
          if (source === "schedule") run(this.#ctx.db, "UPDATE tool_requests SET state = 'declined', result = 'Replaced by a newer one.' WHERE tool_id = ? AND action = ? AND source = 'schedule' AND state = 'waiting'", id, actionId);
          const r = run(
            this.#ctx.db, "INSERT INTO tool_requests (tool_id, version, space, action, input, preview, answers, seed, clock, source, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            id, v.version, space, actionId, JSON.stringify(clean), JSON.stringify(approved), JSON.stringify(answers), seed, clock, source, clock,
          );
          if (source !== "user") this.#note(id, action.title, source, "waiting", "Waits for your approval.");
          return { state: "confirm", request: this.request(r.id) };
        }
      }
      const { result, host } = await this.#execute({ ...base, preview: false, approved, answers, frozen: ask === true });
      if (!result.ok) return this.#fail(id, action, source, result);
      return this.#done(id, action, source, result, host, trial);
    });
  }

  #unattended(t: ToolRow, m: ToolManifest, action: string): boolean {
    return this.#schedules(t, m).some((s) => s.s.action === action && s.on && !s.askFirst);
  }

  #fail(id: string, action: ToolAction, source: Source, r: JobResult): never {
    const message = this.#problem(r);
    this.#note(id, action.title, source, "failed", message);
    throw new UserError(message);
  }

  #done(id: string, action: ToolAction, source: Source, result: JobResult, host: LiveHost, trial: boolean): ToolActionResult {
    const m = messageOf(result);
    if (!trial) this.#note(id, action.title, source, "done", m.message);
    if (!trial && host.effects.length) {
      audit(this.#ctx, source === "user" ? "user" : "tool", "tool.sent", { id, action: action.id, what: host.effects.map((e) => (e.kind === "email" ? `${e.count} email` : e.kind)) });
      void this.mailer.tick();
    }
    return { state: "done", ...m, ...(host.outbox.length && { outbox: host.outbox }) };
  }

  request(id: number): ToolRequestView {
    const r = one<RequestRow>(this.#ctx.db, "SELECT * FROM tool_requests WHERE id = ?", id);
    if (!r) throw new UserError("This request no longer exists.", 404);
    const m = this.#manifest(this.#version(r.tool_id, r.version));
    const action = m.actions.find((a) => a.id === r.action)!;
    const input = JSON.parse(r.input) as Record<string, unknown>;
    return {
      id: r.id, toolId: r.tool_id, toolName: m.name, actionTitle: action.title, source: r.source, state: r.state, preview: JSON.parse(r.preview) as ToolPreview, result: r.result, createdAt: r.created_at, trial: r.space === "trial",
      input: action.input.filter((f) => f.type !== "hidden" && input[f.key] !== "" && input[f.key] !== null).map((f) => ({ label: f.label, value: f.type === "checkbox" ? (input[f.key] ? "Yes" : "No") : String(input[f.key]).slice(0, 2000) })),
    };
  }

  waiting(): ToolRequestView[] {
    return all<{ id: number }>(this.#ctx.db, "SELECT id FROM tool_requests WHERE state = 'waiting' AND space = 'live' AND source != 'user' ORDER BY id DESC LIMIT 50").map((r) => this.request(r.id));
  }

  #declineWaiting(id: string, space: Space): void {
    run(this.#ctx.db, "UPDATE tool_requests SET state = 'declined', result = 'The tool changed.' WHERE tool_id = ? AND space = ? AND state = 'waiting'", id, space);
  }

  /** Only the signed-in person reaches this. The run repeats the preview, and stops if it wants to send anything else. */
  async decide(requestId: number, yes: boolean): Promise<ToolActionResult> {
    const r = one<RequestRow>(this.#ctx.db, "SELECT * FROM tool_requests WHERE id = ?", requestId);
    if (!r) throw new UserError("This request no longer exists.", 404);
    const end = (state: RequestRow["state"], result: string | null) => run(this.#ctx.db, "UPDATE tool_requests SET state = ?, result = ?, answers = '[]', decided_at = ? WHERE id = ?", state, result, this.#ctx.now(), requestId);
    const gone = () => new UserError(r.state === "declined" ? "This request was withdrawn, because the tool changed." : "This request was already decided.", 409);
    if (r.state !== "waiting") throw gone();
    const trial = r.space === "trial";
    const t = this.#row(r.tool_id);
    const v = this.#pick(t, trial);
    const m = this.#manifest(v);
    const action = m.actions.find((a) => a.id === r.action)!;
    if (!yes) {
      end("declined", "You said no.");
      if (r.source !== "user") this.#note(t.id, action.title, r.source, "declined", "You said no.");
      return { state: "done", message: "Nothing was sent." };
    }
    if (v.version !== r.version || (!trial && t.status !== "on")) {
      end("declined", "The tool changed.");
      throw new UserError("The tool changed in the meantime. Please start this again.", 409);
    }
    if (getSettings(this.#ctx).paused) throw new UserError("Publishing is stopped. Start it again first, then press Send.", 409);
    if (!run(this.#ctx.db, "UPDATE tool_requests SET state = 'running' WHERE id = ? AND state = 'waiting'", requestId).changes) throw gone();
    return this.#lock(t.id, async () => {
      try {
        const input = JSON.parse(r.input) as Record<string, unknown>;
        const { result, host } = await this.#execute({
          t, v, space: r.space, action, preview: false, approved: JSON.parse(r.preview) as ToolPreview, answers: JSON.parse(r.answers) as Recorded[], seed: r.seed, clock: r.clock, frozen: true,
          job: { kind: "action", settings: this.#visible(t, m), action: r.action, input },
        });
        if (!result.ok) return this.#fail(t.id, action, r.source, result);
        const done = this.#done(t.id, action, r.source, result, host, trial);
        end("done", (done as { message: string }).message);
        return done;
      } catch (e) {
        end("failed", e instanceof UserError ? e.message : "Something went wrong inside the app.");
        throw e;
      }
    });
  }

  /* Schedules */

  #schedules(t: ToolRow, m: ToolManifest): { key: string; s: ToolSchedule; on: boolean; askFirst: boolean }[] {
    const o = this.#options(t).schedules;
    return m.schedules.map((s, i) => {
      const key = `${s.action}-${i}`;
      const { on = true, askFirst = true, ...times } = o[key] ?? {};
      return { key, s: { ...s, ...times }, on, askFirst };
    });
  }

  #plan(id: string): void {
    const t = this.#row(id);
    if (t.version === null) return;
    const zone = getSettings(this.#ctx).timezone;
    const next = Object.fromEntries(this.#schedules(t, this.#manifest(this.#version(id, t.version))).filter((s) => s.on).map((s) => [s.key, nextRun(s.s, this.#ctx.now(), zone)]));
    run(this.#ctx.db, "UPDATE tools SET next_runs = ? WHERE id = ?", JSON.stringify(next), id);
  }

  /** Counts all planned times from now, so that nothing from before is done afterwards. */
  replan(): void {
    for (const t of all<{ id: string }>(this.#ctx.db, "SELECT id FROM tools WHERE status = 'on'")) this.#plan(t.id);
  }

  /** A round that has begun is finished, because its next times are saved already. */
  tick(): Promise<void> {
    if (asleep(this.#ctx)) return Promise.resolve();
    const mine = this.#round().finally(() => this.#active.delete(mine));
    this.#active.add(mine);
    return mine;
  }

  async #round(): Promise<void> {
    const now = this.#ctx.now();
    const { timezone, lateMinutes, paused } = getSettings(this.#ctx);
    // First every next time is saved, and only then the work starts. An action can take longer than the pause until
    // the next look here, and the app can stop in the middle of it. Nothing may run twice because of that.
    const work: { id: string; action: string; careful: boolean; title: string }[] = [];
    for (const t of all<ToolRow>(this.#ctx.db, "SELECT * FROM tools WHERE status = 'on' AND next_runs != '{}'")) {
      const next = JSON.parse(t.next_runs) as Record<string, number>;
      const m = this.#manifest(this.#version(t.id, t.version));
      for (const s of this.#schedules(t, m)) {
        const due = next[s.key];
        if (!s.on || due === undefined || due > now) continue;
        next[s.key] = nextRun(s.s, now, timezone);
        run(this.#ctx.db, "UPDATE tools SET next_runs = ? WHERE id = ?", JSON.stringify(next), t.id);
        const action = m.actions.find((a) => a.id === s.s.action)!;
        if (now - due > lateMinutes * 60_000) this.#note(t.id, s.s.title, "schedule", "failed", "The app was not running at the planned time.");
        else if (paused && action.sends && !s.askFirst) this.#note(t.id, s.s.title, "schedule", "failed", "Publishing was stopped at the planned time.");
        else work.push({ id: t.id, action: action.id, title: s.s.title, careful: !!action.sends && !s.askFirst });
      }
    }
    for (const w of work) {
      // The Stop button may have been pressed while an earlier one was at work.
      if (w.careful && getSettings(this.#ctx).paused) this.#note(w.id, w.title, "schedule", "failed", "Publishing was stopped at the planned time.");
      else await this.run(w.id, w.action, {}, "schedule").catch((e: unknown) => void (e instanceof UserError || console.error("Schedule:", e)));
    }
  }

  /* Connectors made in the chat */

  #allConnectors(): Map<string, Connector> {
    this.#connectors ??= new Map(
      all<ToolRow>(this.#ctx.db, "SELECT * FROM tools WHERE status = 'on'").flatMap((t) => {
        const v = this.#version(t.id, t.version);
        const m = this.#manifest(v);
        return m.connector ? [[m.connector.network, toolConnector(this.#ctx, m, v.code)] as const] : [];
      }),
    );
    return this.#connectors;
  }
  /** All tools were replaced at once. */
  forget = (): void => void (this.#connectors = null);
  connector = (id: string): Connector | undefined => this.#allConnectors().get(id);
  connectors = (): Connector[] => [...this.#allConnectors().values()];
  networks = (): Network[] => this.connectors().filter((c) => !network(c.network)).map((c) => ({ id: c.network, name: c.name, country: WORLDWIDE, type: "tool", theme: "Your own tools", uses: ["posts"], best: ["text"], grade: "A", wave: 1, limit: c.limits.text }));

  /* Moving between the computer and the server */

  /** Everything a tool needs to go on at another place, without the letters' texts. */
  exportState(id: string): ToolState {
    const t = this.#row(id);
    return {
      data: allRows(this.#ctx.db, id, "live"), settings: this.#settings(t), options: { ...this.#options(t), emailAccountId: undefined },
      mail: all(this.#ctx.db, "SELECT campaign, address, name, subject, status, error, created_at, sent_at, token FROM tool_mail WHERE tool_id = ? AND space = 'live' ORDER BY id", id),
      optouts: all(this.#ctx.db, "SELECT address, at, source FROM optouts"),
    };
  }

  importState(id: string, s: Partial<ToolState>): void {
    transaction(this.#ctx.db, () => {
      if (s.data) {
        run(this.#ctx.db, "DELETE FROM tool_data WHERE tool_id = ? AND space = 'live'", id);
        for (const r of s.data) putRow(this.#ctx.db, id, "live", r);
      }
      for (const m of s.mail ?? []) {
        run(this.#ctx.db, "INSERT INTO tool_mail (tool_id, space, campaign, address, name, subject, text, token, status, error, created_at, sent_at) VALUES (?, 'live', ?, ?, ?, ?, '', ?, ?, ?, ?, ?) ON CONFLICT (tool_id, space, campaign, address) DO UPDATE SET status = excluded.status, error = excluded.error, sent_at = excluded.sent_at",
          id, m.campaign, m.address, m.name, m.subject, m.token, m.status, m.error, m.created_at, m.sent_at);
      }
      // Whoever said stop in one place is left alone in both.
      for (const o of s.optouts ?? []) run(this.#ctx.db, "INSERT INTO optouts VALUES (?, ?, ?) ON CONFLICT DO NOTHING", o.address, o.at, o.source);
      if (s.settings) run(this.#ctx.db, "UPDATE tools SET settings = ? WHERE id = ?", this.#ctx.vault.encryptJson(s.settings), id);
      if (s.options) {
        const { emailAccountId: _, ...rest } = s.options;
        run(this.#ctx.db, "UPDATE tools SET options = ? WHERE id = ?", JSON.stringify({ ...this.#options(this.#row(id)), ...rest }), id);
      }
    });
    this.#plan(id);
  }

  /** What another copy of the app sent. The checks are repeated here before anything is switched on. */
  async install(p: ToolPackage, note: string, state: Partial<ToolState>): Promise<ToolReport> {
    const id = p.manifest.id;
    const hash = packageHash(p);
    const same = this.exists(id) && one<VersionRow>(this.#ctx.db, "SELECT * FROM tool_versions WHERE tool_id = ? AND hash = ? AND approved_at IS NOT NULL ORDER BY version DESC", id, hash);
    const report = await checkPackage(this.#ctx, p);
    if (!report.ok) return report;
    if (same) transaction(this.#ctx.db, () => this.#switch({ ...this.#row(id), status: "on" }, same, "computer"));
    else {
      await this.saveDraft(p, note, "computer", this.exists(id));
      const t = this.#row(id);
      transaction(this.#ctx.db, () => {
        this.#switch({ ...t, status: "on" }, this.#version(id, t.draft), "computer");
        run(this.#ctx.db, "UPDATE tools SET draft = NULL, trial_ready = 0 WHERE id = ?", id);
      });
    }
    this.importState(id, state);
    return report;
  }

  serverHash(id: string, hash?: string | null): string | null {
    if (hash !== undefined) run(this.#ctx.db, "UPDATE tools SET server_hash = ? WHERE id = ?", hash, id);
    return this.#row(id).server_hash;
  }

  /** The running version, for the other side to compare. */
  currentHash(id: string): string | null {
    const t = one<ToolRow>(this.#ctx.db, "SELECT * FROM tools WHERE id = ?", id);
    return t && t.version !== null ? this.#version(id, t.version).hash : null;
  }

  busyMail(id: string): number {
    return one<{ n: number }>(this.#ctx.db, "SELECT COUNT(*) n FROM tool_mail WHERE tool_id = ? AND space = 'live' AND status IN ('waiting', 'sending')", id)!.n;
  }
}

export interface ToolState {
  data: { name: string; id: string; value: string }[];
  settings: Record<string, string>;
  options: Partial<ToolOptions>;
  mail: { campaign: string; address: string; name: string; subject: string; status: string; error: string | null; created_at: number; sent_at: number | null; token: string }[];
  optouts: { address: string; at: number; source: string }[];
}

function messageOf(r: JobResult): { message: string; page?: string; params?: Record<string, unknown> } {
  const v = (typeof r.value === "string" ? { message: r.value } : (r.value ?? {})) as { message?: unknown; page?: unknown; params?: unknown };
  return {
    message: typeof v.message === "string" && v.message ? v.message.slice(0, 2000) : "Done.",
    ...(typeof v.page === "string" && { page: v.page }),
    ...(v.params && typeof v.params === "object" ? { params: v.params as Record<string, unknown> } : {}),
  };
}
