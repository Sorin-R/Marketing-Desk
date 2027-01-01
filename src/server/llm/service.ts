import net from "node:net";
import { z } from "zod";
import type { Capabilities, Connection, Effort, TestReport, Usage } from "../../shared/types.ts";
import { type Ctx, getSettings, saveSettings, UserError } from "../context.ts";
import { all, one, run } from "../db.ts";
import { isPublicAddress } from "../page.ts";
import { anthropic } from "./anthropic.ts";
import { chatgpt } from "./chatgpt.ts";
import { accessKey, accounts } from "./chatgpt-account.ts";
import { canUseBackup, LlmError, toLlmError } from "./errors.ts";
import { gemini } from "./gemini.ts";
import { openai, openaiResponses } from "./openai.ts";
import { PROVIDERS, provider } from "./providers.ts";
import { jsonSchema } from "./schema.ts";
import type { Adapter, LlmReply, LlmRequest, Target, Turn } from "./types.ts";

const ADAPTERS: Record<string, Adapter> = { anthropic, openai, "openai-responses": openaiResponses, gemini, chatgpt };
export const adapterFor = (providerId: string): Adapter => ADAPTERS[provider(providerId).adapter]!;

export type Role = "chat" | "writing" | "checking" | "learning";

interface Row {
  id: number; provider: string; label: string; base_url: string; api_key: string | null; model: string; effort: Effort;
  monthly_limit: number | null; price_in: number | null; price_out: number | null; backup_id: number | null; account_id: number | null;
  capabilities: string; last_test: string | null;
}

export interface ConnectionInput {
  provider: string;
  label?: string;
  baseUrl?: string;
  /** undefined keeps the saved key. */
  apiKey?: string;
  model: string;
  effort: Effort;
  monthlyLimit?: number | null;
  priceIn?: number | null;
  priceOut?: number | null;
  backupId?: number | null;
  /** The subscription that pays, for providers without a key. */
  accountId?: number;
}

/** This computer, the home network, or a neighbour in Docker. Only there may a key travel without https. */
export function isNearby(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, "");
  return net.isIP(host) ? !isPublicAddress(host) : !host.includes(".") || /\.(localhost|local|lan|internal|home\.arpa)$/.test(host);
}

function cleanUrl(value: string): string {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    throw new UserError("The web address is not valid. It should start with https://");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new UserError("The web address must start with https:// or http://");
  if (url.protocol === "http:" && !isNearby(url.hostname)) throw new UserError("Use an address that starts with https://. Otherwise others on the way can read your key and your texts.");
  if (url.username || url.password) throw new UserError("Put the key in the API key box, not in the web address.");
  return url.href.replace(/\/+$/, "");
}

export interface Searcher { id: number; provider: string; label: string; model: string; /** Dollars for one search. */ price: number; priceIn: number | null; priceOut: number | null; /** Paid with a subscription. */ plan: boolean }

export class Llm {
  #ctx: Ctx;
  constructor(ctx: Ctx) {
    this.#ctx = ctx;
  }

  #monthStart(): number {
    const d = new Date(this.#ctx.now());
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
  }

  #row(id: number): Row {
    const row = one<Row>(this.#ctx.hub.db, "SELECT * FROM llm_connections WHERE id = ?", id);
    if (!row) throw new UserError("This model connection no longer exists.", 404);
    return row;
  }

  #usage(id: number): { cost: number; tokens: number } {
    return one<{ cost: number; tokens: number }>(
      this.#ctx.hub.db,
      "SELECT COALESCE(SUM(cost), 0) cost, COALESCE(SUM(tokens_in + tokens_out), 0) tokens FROM llm_usage WHERE connection_id = ? AND at >= ?",
      id, this.#monthStart(),
    )!;
  }

  #view(row: Row): Connection {
    const key = row.api_key ? this.#ctx.vault.decrypt(row.api_key) : null;
    const usage = this.#usage(row.id);
    return {
      id: row.id, provider: row.provider, label: row.label, baseUrl: row.base_url,
      keyHint: key ? (key.length > 12 ? key.slice(-4) : "set") : null, account: row.account_id === null ? null : accounts(this.#ctx.hub).find((a) => a.id === row.account_id) ?? null,
      model: row.model, effort: row.effort, monthlyLimit: row.monthly_limit, priceIn: row.price_in, priceOut: row.price_out,
      backupId: row.backup_id, capabilities: JSON.parse(row.capabilities) as Capabilities,
      readsPdf: provider(row.provider).readsPdf === true,
      lastTest: row.last_test ? (JSON.parse(row.last_test) as TestReport) : null,
      spentThisMonth: usage.cost, tokensThisMonth: usage.tokens,
    };
  }

  target(id: number): Target {
    const row = this.#row(id);
    return {
      provider: row.provider, baseUrl: row.base_url, apiKey: row.api_key ? this.#ctx.vault.decrypt(row.api_key) : null,
      model: row.model, effort: row.effort, capabilities: JSON.parse(row.capabilities) as Capabilities,
      ...(row.account_id !== null && { account: this.#account(row.account_id) }),
    };
  }
  #account = (id: number): Target["account"] => ({ key: (refused) => accessKey(this.#ctx.hub, id, refused), fetch: this.#ctx.hub.fetch });

  list(): Connection[] {
    return this.every().filter((c) => !provider(c.provider).makesOnly);
  }
  /** Also services that make videos and cannot write. */
  every(): Connection[] {
    return all<Row>(this.#ctx.hub.db, "SELECT * FROM llm_connections ORDER BY id").map((r) => this.#view(r));
  }

  /** Which word for an effort a model has accepted. null: none. */
  #words = new Map<string, string | null>();

  /** What each business used this month, over all models. "business" is null for businesses that are deleted. */
  used(): Usage[] {
    return all<Usage>(
      this.#ctx.hub.db,
      `SELECT b.id AS business, COALESCE(SUM(u.cost), 0) AS cost, SUM(u.tokens_in + u.tokens_out) AS tokens
       FROM llm_usage u LEFT JOIN businesses b ON b.id = u.business WHERE u.at >= ? GROUP BY b.id ORDER BY cost DESC, tokens DESC`,
      this.#monthStart(),
    );
  }

  get(id: number): Connection {
    return this.#view(this.#row(id));
  }

  #check(input: ConnectionInput, id: number | null) {
    if (!PROVIDERS.some((x) => x.id === input.provider)) throw new UserError("Choose a provider from the list.");
    const p = provider(input.provider);
    if (!input.model.trim()) throw new UserError("Choose a model.");
    if (input.monthlyLimit != null && p.group !== "Free, on your own computer" && (input.priceIn == null || input.priceOut == null)) {
      throw new UserError("A spending limit needs the model's price. Enter the input and output price first.");
    }
    if (input.backupId != null) {
      if (input.backupId === id) throw new UserError("A model cannot be its own backup.");
      this.#row(input.backupId);
    }
    if (p.signIn === "plan") {
      if (!accounts(this.#ctx.hub).some((a) => a.id === input.accountId && a.signedIn)) throw new UserError(`Sign in to your ${p.name} first.`);
      // Its keys go to this one address and to no other.
      return { p, baseUrl: p.baseUrl, account: input.accountId!, input: { ...input, apiKey: undefined, monthlyLimit: null, priceIn: null, priceOut: null } };
    }
    return { p, baseUrl: cleanUrl(input.baseUrl || p.baseUrl), account: null, input };
  }

  create(typed: ConnectionInput): Connection {
    const { p, baseUrl, account, input } = this.#check(typed, null);
    if (p.needsKey && !input.apiKey?.trim()) throw new UserError("Enter the API key.");
    const key = input.apiKey?.trim() ? this.#ctx.vault.encrypt(input.apiKey.trim()) : null;
    const { id } = run(
      this.#ctx.hub.db,
      `INSERT INTO llm_connections (provider, label, base_url, api_key, model, effort, monthly_limit, price_in, price_out, backup_id, account_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      p.id, input.label?.trim() || p.name, baseUrl, key, input.model.trim(), input.effort,
      input.monthlyLimit ?? null, input.priceIn ?? null, input.priceOut ?? null, input.backupId ?? null, account, this.#ctx.now(),
    );
    const { roles } = getSettings(this.#ctx);
    if (roles.default === undefined && !p.makesOnly) saveSettings(this.#ctx, { roles: { ...roles, default: id } });
    return this.get(id);
  }

  update(id: number, typed: ConnectionInput): Connection {
    const old = this.#row(id);
    const { p, baseUrl, account, input } = this.#check(typed, id);
    // A saved key must never be sent to a different address than the one it was entered for.
    const moved = p.id !== old.provider || new URL(baseUrl).origin !== new URL(old.base_url).origin;
    if (moved && old.api_key && account === null && input.apiKey === undefined) throw new UserError("The web address changed, so please enter the API key again.");
    const key = account !== null ? null : input.apiKey === undefined ? old.api_key : input.apiKey.trim() ? this.#ctx.vault.encrypt(input.apiKey.trim()) : null;
    if (p.needsKey && !key) throw new UserError("Enter the API key.");
    const changed = moved || baseUrl !== old.base_url || input.model.trim() !== old.model || input.effort !== old.effort || input.apiKey !== undefined || account !== old.account_id;
    run(
      this.#ctx.hub.db,
      `UPDATE llm_connections SET provider = ?, label = ?, base_url = ?, api_key = ?, model = ?, effort = ?, monthly_limit = ?,
       price_in = ?, price_out = ?, backup_id = ?, account_id = ?, capabilities = ?, last_test = ? WHERE id = ?`,
      p.id, input.label?.trim() || p.name, baseUrl, key, input.model.trim(), input.effort, input.monthlyLimit ?? null,
      input.priceIn ?? null, input.priceOut ?? null, input.backupId ?? null, account,
      changed ? "{}" : old.capabilities, changed ? null : old.last_test, id,
    );
    return this.get(id);
  }

  /** The subscription that no model uses any more, if there is one. */
  remove(id: number): number | null {
    const { account_id: account } = this.#row(id);
    run(this.#ctx.hub.db, "DELETE FROM llm_connections WHERE id = ?", id);
    const roles = Object.fromEntries(Object.entries(getSettings(this.#ctx).roles).filter(([, v]) => v !== id));
    if (roles.default === undefined) {
      const next = this.list()[0];
      if (next) roles.default = next.id;
    }
    saveSettings(this.#ctx, { roles });
    return account !== null && !one(this.#ctx.hub.db, "SELECT 1 FROM llm_connections WHERE account_id = ?", account) ? account : null;
  }

  saveTest(id: number, capabilities: Capabilities, report: TestReport): void {
    run(this.#ctx.hub.db, "UPDATE llm_connections SET capabilities = ?, last_test = ? WHERE id = ?", JSON.stringify(capabilities), JSON.stringify(report), id);
  }

  /** Models offered by a provider, before or after the connection is saved. */
  async models(input: { provider: string; baseUrl?: string; apiKey?: string; connectionId?: number; accountId?: number }) {
    const p = provider(input.provider);
    if (p.noModelList) return [];
    if (p.signIn === "plan") {
      if (input.accountId === undefined) throw new UserError(`Sign in to your ${p.name} first.`);
      return adapterFor(p.id).models({ provider: p.id, baseUrl: p.baseUrl, apiKey: null, model: "", effort: "auto", capabilities: {}, account: this.#account(input.accountId) }, AbortSignal.timeout(20_000));
    }
    const baseUrl = cleanUrl(input.baseUrl || p.baseUrl);
    let apiKey = input.apiKey?.trim() || null;
    if (!apiKey && input.connectionId !== undefined) {
      const saved = this.target(input.connectionId);
      if (saved.provider !== p.id || new URL(saved.baseUrl).origin !== new URL(baseUrl).origin) {
        throw new UserError("The web address changed, so please enter the API key again.");
      }
      apiKey = saved.apiKey;
    }
    return adapterFor(p.id).models({ provider: p.id, baseUrl, apiKey, model: "", effort: "auto", capabilities: {} }, AbortSignal.timeout(20_000));
  }

  connectionFor(role: Role): number {
    const { roles } = getSettings(this.#ctx);
    const id = roles[role] ?? roles.default;
    if (id === undefined) throw new UserError("Add an AI model first, in Settings.", 409);
    return id;
  }

  /** Every model whose provider can search the web. */
  searchers(): Searcher[] {
    return all<Row>(this.#ctx.hub.db, "SELECT * FROM llm_connections ORDER BY id").filter((r) => provider(r.provider).search !== undefined)
      .map((r) => ({ id: r.id, provider: r.provider, label: r.label, model: r.model, price: provider(r.provider).search!, priceIn: r.price_in, priceOut: r.price_out, plan: r.account_id !== null }));
  }
  /** The model of this job if its provider can search the web. Otherwise any other one that can. null: none. */
  searcher(role: Role): Searcher | null {
    const { roles } = getSettings(this.#ctx), list = this.searchers();
    return [roles[role], roles.default, roles.chat].flatMap((id) => list.find((s) => s.id === id) ?? [])[0] ?? list[0] ?? null;
  }

  /** Asks exactly this model, and no backup in its place. */
  ask = (id: number, purpose: string, req: LlmRequest): Promise<LlmReply> => this.#once(id, purpose, req);

  /** Whether the model of this job can look at pictures. The Test button finds out. */
  sees(role: Role): boolean {
    return this.get(this.connectionFor(role)).capabilities.vision === true;
  }

  record(id: number, purpose: string, reply: LlmReply): number | null {
    const row = this.#row(id);
    const cost = row.price_in != null && row.price_out != null ? (reply.tokensIn * row.price_in + reply.tokensOut * row.price_out) / 1e6 + (reply.searches ?? 0) * (provider(row.provider).search ?? 0) : null;
    run(
      this.#ctx.hub.db, "INSERT INTO llm_usage (connection_id, model, purpose, tokens_in, tokens_out, cost, at, business) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      id, reply.model, purpose, reply.tokensIn, reply.tokensOut, cost, this.#ctx.now(), this.#ctx.business,
    );
    return cost;
  }

  /** Pictures and voice notes have prices of their own. They count towards the same monthly limit. */
  recordOther(id: number, purpose: "picture" | "voice" | "video" | "music", r: { model: string; tokensIn: number; tokensOut: number; cost: number }): number {
    return run(this.#ctx.hub.db, "INSERT INTO llm_usage (connection_id, model, purpose, tokens_in, tokens_out, cost, at, business) VALUES (?, ?, ?, ?, ?, ?, ?, ?)", id, r.model, purpose, r.tokensIn, r.tokensOut, r.cost, this.#ctx.now(), this.#ctx.business).id;
  }
  /** A video is counted when it is ordered, so that the limit knows about it. Afterwards the real cost takes that place. */
  correct(usage: number, r: { cost: number; tokensIn?: number; tokensOut?: number }): void {
    run(this.#ctx.hub.db, "UPDATE llm_usage SET cost = ?, tokens_in = ?, tokens_out = ? WHERE id = ?", r.cost, r.tokensIn ?? 0, r.tokensOut ?? 0, usage);
  }
  /** Dollars this month for one kind of work, by all AIs and for all businesses. */
  spentOn(purpose: "video"): number {
    return one<{ cost: number }>(this.#ctx.hub.db, "SELECT COALESCE(SUM(cost), 0) cost FROM llm_usage WHERE purpose = ? AND at >= ?", purpose, this.#monthStart())!.cost;
  }
  /** The voice that new videos get, such as "openai:marin". */
  usualVoice = (): string => getSettings(this.#ctx).voice ?? "";

  /** Stops before the money is spent, not after. */
  checkLimit(id: number, expected: number): void {
    const { monthly_limit } = this.#row(id);
    if (monthly_limit != null && this.#usage(id).cost + expected > monthly_limit) throw new LlmError("limit", "", "This would go over the monthly spending limit you set for this AI. You can change the limit in Settings.");
  }

  async #once(id: number, purpose: string, req: LlmRequest): Promise<LlmReply> {
    const row = this.#row(id);
    if (row.monthly_limit != null && this.#usage(id).cost >= row.monthly_limit) throw new LlmError("limit");
    const signal = AbortSignal.any([AbortSignal.timeout(300_000), ...(req.signal ? [req.signal] : [])]);
    const { vision } = JSON.parse(row.capabilities) as Capabilities;
    const turns = fit(req.turns, vision === true, provider(row.provider).readsPdf === true);
    const reply = await this.#withEffort(id, { ...req, turns, signal }, signal);
    const cost = this.record(id, purpose, reply);
    req.onCost?.(cost);
    return reply;
  }

  /**
   * Models have different words for an effort, and some know none. So the words are tried until one is accepted,
   * and after that the model's own setting. What worked is remembered until the app stops.
   */
  async #withEffort(id: number, req: LlmRequest, signal: AbortSignal): Promise<LlmReply> {
    const own = this.target(id), adapter = adapterFor(own.provider);
    const ask = async (t: Target) => { try { return await adapter.chat(t, req); } catch (e) { throw toLlmError(e, t.apiKey, signal); } };
    const { effort } = req;
    if (!effort || effort === own.effort) return ask(own);
    const key = `${id} ${own.baseUrl} ${own.model} ${effort}`, known = this.#words.get(key);
    const words = effort === "auto" ? [null] : known !== undefined ? [known] : [...adapter.effortWords(effort, own.model), null];
    for (const word of words) {
      try {
        const reply = await ask({ ...own, effort: word === null && effort !== "auto" ? own.effort : effort, capabilities: word === null && effort !== "auto" ? own.capabilities : { ...own.capabilities, effortWire: word } });
        this.#words.set(key, word);
        return reply;
      } catch (e) {
        if (!(e instanceof LlmError) || e.kind !== "request" || word === words.at(-1)) throw e;
      }
    }
    throw new LlmError("request");
  }

  /** One model call. When the chosen model is not available, its backup is tried once. */
  async chat(role: Role, req: LlmRequest, onBackup?: (label: string, reason: string) => void): Promise<LlmReply> {
    const id = req.search ? this.searcher(role)?.id : this.connectionFor(role);
    if (id === undefined) throw new UserError("None of your AI models can search the web.", 409);
    try {
      return await this.#once(id, role, req);
    } catch (e) {
      const backup = this.#row(id).backup_id;
      if (!(e instanceof LlmError) || !canUseBackup(e) || backup == null || (req.search && provider(this.#row(backup).provider).search === undefined)) throw e;
      onBackup?.(this.#row(backup).label, e.message);
      return await this.#once(backup, role, req);
    }
  }

  /** Ask for data in a fixed shape. The answer is checked, and one correction is allowed. */
  async json<T>(role: Role, schema: z.ZodType<T>, req: Omit<LlmRequest, "json" | "tools" | "onText">, onReply?: (reply: LlmReply) => void): Promise<T> {
    const system = `${req.system}\n\nReply with one JSON object and nothing else. It must match this JSON Schema:\n${JSON.stringify(jsonSchema(schema))}`;
    const turns = [...req.turns];
    let lost = false;
    for (let attempt = 0; ; attempt++) {
      // What it has found is in its first answer already, and a second search would cost the same again. Only when that answer holds nothing
      // does it search once more, and without the fixed format, in case that was what stopped it.
      const reply = await this.chat(role, { ...req, system, turns, ...(!lost && { json: schema }), ...(req.search && attempt > 0 && !lost && { search: { ...req.search, most: 0 } }) });
      onReply?.(reply);
      if (reply.stop === "refusal") throw new LlmError("output", reply.text, "The model declined this request. Try different wording.");
      const parsed = readJson(reply.text, schema);
      if (parsed.ok) return parsed.value;
      const said = reply.text.trim();
      if (attempt === (req.search ? 2 : 1)) throw new LlmError("output", parsed.problem, req.search && `The AI searched, but gave no list that the app can use. ${said ? `It said: “${said.slice(0, 300)}”` : "Its answer was empty."}`);
      // Whole sentences can still become a list, without another search.
      if (req.search && attempt === 0 && said.length < 120) {
        lost = true;
        continue;
      }
      lost = false;
      turns.push({ role: "assistant", text: reply.text || "(empty)", toolCalls: [] });
      turns.push({ role: "user", text: `That could not be used: ${parsed.problem}\nSend the corrected JSON object only.` });
    }
  }
}

/** Most services refuse a whole message because of one thing that their model cannot open. So that is left out, and the model hears about it. */
function fit(turns: Turn[], sees: boolean, readsPdf: boolean): Turn[] {
  return turns.map((t): Turn => {
    if (t.role !== "user" || !((t.images?.length && !sees) || (t.papers?.length && !readsPdf))) return t;
    const { images = [], papers = [], ...rest } = t;
    const gone = [
      !sees && images.length > 0 && "You do not get the pictures of this message, because the AI model chosen here cannot look at pictures, or was not tested yet. Tell the owner, and that they can choose another model below the box to write in, or press Test in Settings, AI models.",
      !readsPdf && papers.length > 0 && `You do not get ${papers.map((p) => JSON.stringify(p.name)).join(", ")}, because the AI model chosen here cannot open PDF files. Tell the owner, and that they can choose another model, or add the file as Word or text.`,
    ].filter(Boolean).join("\n");
    return { ...rest, text: `${gone}\n\n${rest.text}`, ...(sees && images.length && { images }), ...(readsPdf && papers.length && { papers }) };
  });
}

export function readJson<T>(text: string, schema: z.ZodType<T>): { ok: true; value: T } | { ok: false; problem: string } {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end < start) return { ok: false, problem: "there is no JSON object in the answer" };
  let value: unknown;
  try {
    value = JSON.parse(text.slice(start, end + 1));
  } catch (e) {
    return { ok: false, problem: (e as Error).message };
  }
  const checked = schema.safeParse(value);
  return checked.success ? { ok: true, value: checked.data } : { ok: false, problem: z.prettifyError(checked.error) };
}
