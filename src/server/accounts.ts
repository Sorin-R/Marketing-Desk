import { cleanOptions, OptionProblem, OPTIONS, type Options } from "../shared/options.ts";
import { localToUtc } from "../shared/time.ts";
import type { Account, ConnectorField, Limits } from "../shared/types.ts";
import { audit, type Ctx, getSettings, UserError } from "./context.ts";
import { createHttp } from "./connectors/http.ts";
import { connector } from "./connectors/index.ts";
import { forgetVideos, pictureAddress, videoAddress } from "./connectors/meta.ts";
import { type Connector, type ConnectorCtx, type Credentials, type MediaFile, PublishError } from "./connectors/types.ts";
import { all, one, run, transaction } from "./db.ts";
import { isOptedOut } from "./optouts.ts";

interface Row {
  id: number;
  network: string;
  label: string;
  credentials: string;
  meta: string;
  status: "ok" | "error";
  last_error: string | null;
  usual: string | null;
}

const need = (ctx: Ctx, network: string): Connector => {
  const c = connector(ctx, network);
  if (!c) throw new UserError("Automatic posting to this network is not available yet.");
  return c;
};

/** Both have the key of a Facebook Page. One that works comes first. */
const pages = (ctx: Ctx) => all<Row>(ctx.db, "SELECT * FROM accounts WHERE network IN ('facebook', 'instagram') ORDER BY status = 'ok' DESC, network, id");
const NO_PAGE = "for pictures, connect your Facebook Page too. The network takes them only from a web address, so the app puts them on your Page first, where nobody sees them.";

/** What the owner usually wants there: chosen on the page Channels, or before that when the channel was connected. */
function settingsOf(ctx: Ctx, c: Connector | undefined, row: Row): Pick<Account, "usual" | "cannot"> {
  let asked: Options = {}, cannot = {};
  try {
    const creds = c?.usual || c?.cannot ? ctx.vault.decryptJson<Credentials>(row.credentials) : {};
    asked = c?.usual?.(creds) ?? {};
    cannot = c?.cannot?.(creds) ?? {};
  } catch { /* A key that cannot be read any more shows itself when something is sent. */ }
  return { usual: { ...asked, ...(row.usual ? (JSON.parse(row.usual) as Options) : {}) }, cannot };
}

function view(ctx: Ctx, row: Row): Account {
  const { limits, note } = JSON.parse(row.meta) as { limits?: Partial<Limits>; note?: string };
  const c = connector(ctx, row.network);
  const base = { id: row.id, network: row.network, label: row.label.trim(), ...settingsOf(ctx, c, row) };
  // The connection came from a tool that is switched off. The account stays, so that it works again later.
  if (!c) return { ...base, status: "error", lastError: "The tool for this network is switched off.", note: null, limits: { text: 100_000, media: 0, mediaTypes: [], mediaSize: 0 } };
  return { ...base, status: row.status, lastError: row.last_error, note: note ?? null, limits: { ...c.limits, ...limits, ...(c.viaPage && !pages(ctx).length && { noMedia: NO_PAGE }) } };
}

/** Puts a picture on the Page without showing it to anybody, so that another network can fetch it from there. */
async function overPage(ctx: Ctx, file: MediaFile, from: ConnectorCtx): Promise<string> {
  for (const row of pages(ctx)) {
    const { creds: _, http: __, ...rest } = from;
    try {
      const cx = connectorCtx(ctx, connector(ctx, row.network)!, ctx.vault.decryptJson<Credentials>(row.credentials), rest);
      return await (file.mime.startsWith("video/") ? videoAddress : pictureAddress)(cx, file);
    } catch (e) {
      if (!(e instanceof PublishError) || !e.login) throw e;
      // This is about the Page, and not about the account that the post goes to.
      run(ctx.db, "UPDATE accounts SET status = 'error', last_error = ? WHERE id = ?", e.message, row.id);
    }
  }
  throw new PublishError("fatal", pages(ctx).length ? "The pictures go over your Facebook Page, and Meta no longer accepts its key. Open Channels, connect the Page again and press Try again." : `${NO_PAGE[0]!.toUpperCase()}${NO_PAGE.slice(1)}`);
}

export function connectorCtx(ctx: Ctx, c: Connector, creds: Credentials, extra: Partial<ConnectorCtx> = {}): ConnectorCtx {
  const cx: ConnectorCtx = {
    creds,
    http: createHttp({ fetch: ctx.fetch, hosts: c.hosts(creds), creds, secretKeys: [...c.fields.filter((f) => f.type === "secret").map((f) => f.key), "token", "refresh"] }),
    idempotencyKey: "",
    state: {},
    saveState: () => {},
    optedOut: (address) => isOptedOut(ctx, address),
    webAddress: (file) => overPage(ctx, file, cx),
    clearAddresses: async () => {
      const { creds: _, http: __, ...rest } = cx;
      let left = Object.keys(cx.state.videos ?? {}).length;
      for (const row of left ? pages(ctx) : []) if (left) left = await forgetVideos(connectorCtx(ctx, connector(ctx, row.network)!, ctx.vault.decryptJson<Credentials>(row.credentials), rest));
      return left;
    },
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    now: ctx.now,
    moment: (local) => localToUtc(local, getSettings(ctx).timezone),
    ...extra,
  };
  return cx;
}

export function clean(fields: ConnectorField[], input: Record<string, unknown>): Credentials {
  const creds: Credentials = {};
  for (const f of fields) {
    if (f.when && creds[f.when[0]] !== f.when[1]) continue;
    const raw = input[f.key];
    const value = f.type === "checkbox" ? (raw === true || raw === "true" ? "true" : "") : typeof raw === "string" ? raw.trim() : (f.value ?? "");
    if (f.required && !value) throw new UserError(f.type === "checkbox" ? `Please confirm: ${f.label}.` : f.label.endsWith("?") ? `Answer this first: ${f.label}` : `Fill in: ${f.label}.`);
    if (value && f.options && !f.options.some((o) => o.value === value)) throw new UserError(`Choose again: ${f.label}.`);
    if (value) creds[f.key] = value;
  }
  return creds;
}

export async function check<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (e) {
    if (e instanceof PublishError) throw new UserError(e.message);
    throw e;
  }
}

export const listAccounts = (ctx: Ctx): Account[] => all<Row>(ctx.db, "SELECT * FROM accounts ORDER BY network, id").map((r) => view(ctx, r));

/** The accounts of one network, by the field that names them at the network. */
export const accountsWith = (ctx: Ctx, network: string, field: string): Map<string, number> =>
  new Map(all<Row>(ctx.db, "SELECT * FROM accounts WHERE network = ?", network).map((r) => [ctx.vault.decryptJson<Credentials>(r.credentials)[field] ?? "", r.id]));

/** Stands for one account at a network, whatever its key is. Safe to keep after the login details are deleted. */
function markOf(ctx: Ctx, c: Connector, creds: Credentials, label: string): string {
  const who = c.identity ? c.identity.map((k) => (k === "label" ? label : (creds[k] ?? ""))) : [label, ...Object.entries(creds).sort(([a], [b]) => (a < b ? -1 : 1)).flat()];
  return ctx.vault.mark(JSON.stringify([c.network, ...who]));
}

export function getAccount(ctx: Ctx, id: number): Account | null {
  const row = one<Row>(ctx.db, "SELECT * FROM accounts WHERE id = ?", id);
  return row ? view(ctx, row) : null;
}

export function accountCredentials(ctx: Ctx, id: number): Credentials {
  const row = one<Row>(ctx.db, "SELECT * FROM accounts WHERE id = ?", id);
  if (!row) throw new UserError("This account is no longer connected.", 404);
  return ctx.vault.decryptJson<Credentials>(row.credentials);
}

/** Long enough to send a video over a slow line. */
const SPARE = 20 * 60_000;
const renewing = new WeakMap<Ctx, Map<number, Promise<Credentials>>>();

/**
 * The login details with a key that works for the next minutes. Some networks give keys for an hour or two only.
 * With `atMost`, a key that is older than that is changed too, so that a channel nobody uses stays connected.
 */
export async function freshCredentials(ctx: Ctx, id: number, atMost = Infinity): Promise<Credentials> {
  const jobs = renewing.get(ctx) ?? new Map<number, Promise<Credentials>>();
  renewing.set(ctx, jobs);
  // Such a network takes each renewal key only once. So two at the same time share one answer.
  const running = jobs.get(id);
  if (running) return running;
  const creds = accountCredentials(ctx, id);
  if (!creds.ends || (Number(creds.ends) - ctx.now() > SPARE && ctx.now() - Number(creds.since) < atMost)) return creds;
  const job = (async () => {
    const row = one<Row>(ctx.db, "SELECT * FROM accounts WHERE id = ?", id)!;
    const c = need(ctx, row.network);
    const next = await c.renew!(connectorCtx(ctx, c, creds));
    // Only if the owner has not connected the account again in the meantime.
    if (next) run(ctx.db, "UPDATE accounts SET credentials = ?, last_error = CASE status WHEN 'ok' THEN NULL ELSE last_error END WHERE id = ? AND credentials = ?", ctx.vault.encryptJson(next), id, row.credentials);
    return accountCredentials(ctx, id);
  })().finally(() => jobs.delete(id));
  jobs.set(id, job);
  return job;
}

export async function connectAccount(ctx: Ctx, network: string, input: Record<string, unknown>): Promise<Account> {
  const c = need(ctx, network);
  if (c.signIn) throw new UserError(`${c.name} needs a sign-in on its own page. Press Connect under Channels.`);
  const typed = clean(c.fields, input);
  return saveAccount(ctx, c, c.login ? await check(() => c.login!(connectorCtx(ctx, c, typed))) : typed);
}

/** Nothing is saved until the network has accepted the login details. */
export async function saveAccount(ctx: Ctx, c: Connector, creds: Credentials): Promise<Account> {
  const { network } = c;
  const { label, ...meta } = await check(() => c.verify(connectorCtx(ctx, c, creds)));
  const mark = markOf(ctx, c, creds, label);
  const known = all<Row>(ctx.db, "SELECT * FROM accounts WHERE network = ? ORDER BY id", network).find((r) => markOf(ctx, c, ctx.vault.decryptJson<Credentials>(r.credentials), r.label) === mark)?.id;
  if (known !== undefined) {
    // Planned posts point to this account, so it keeps its place and only gets the new key. An answer from today counts more than an older choice.
    const old = one<Row>(ctx.db, "SELECT * FROM accounts WHERE id = ?", known)!.usual;
    const kept = old && Object.fromEntries(Object.entries(JSON.parse(old) as Options).filter(([key]) => !(key.replace(/Name$/, "") in (c.usual?.(creds) ?? {}))));
    run(ctx.db, "UPDATE accounts SET label = ?, credentials = ?, meta = ?, status = 'ok', last_error = NULL, usual = ? WHERE id = ?", label, ctx.vault.encryptJson(creds), JSON.stringify(meta), kept && Object.keys(kept).length ? JSON.stringify(kept) : null, known);
    audit(ctx, "user", "account.renewed", { network, label });
    return getAccount(ctx, known)!;
  }
  const id = transaction(ctx.db, () => {
    const made = run(
      ctx.db, "INSERT INTO accounts (network, label, credentials, meta, created_at) VALUES (?, ?, ?, ?, ?)",
      network, label, ctx.vault.encryptJson(creds), JSON.stringify(meta), ctx.now(),
    ).id;
    // Posts from before a disconnect belong to it again, so they can be changed, deleted and counted.
    run(ctx.db, "UPDATE post_targets SET account_id = ?, sender = NULL WHERE account_id IS NULL AND network = ? AND sender = ?", made, network, mark);
    return made;
  });
  audit(ctx, "user", "account.connected", { network, label });
  return getAccount(ctx, id)!;
}

export async function recheckAccount(ctx: Ctx, id: number): Promise<Account> {
  const account = getAccount(ctx, id);
  if (!account) throw new UserError("This account is no longer connected.", 404);
  try {
    const c = need(ctx, account.network);
    const { label, ...meta } = await check(async () => c.verify(connectorCtx(ctx, c, await freshCredentials(ctx, id))));
    run(ctx.db, "UPDATE accounts SET label = ?, meta = ?, status = 'ok', last_error = NULL WHERE id = ?", label, JSON.stringify(meta), id);
  } catch (e) {
    if (!(e instanceof UserError)) throw e;
    run(ctx.db, "UPDATE accounts SET status = 'error', last_error = ? WHERE id = ?", e.message, id);
  }
  return getAccount(ctx, id)!;
}

/** What posts on this channel have when nothing else is chosen. Approved posts keep what they were approved with. */
export function setUsual(ctx: Ctx, id: number, raw: Record<string, unknown>): Account {
  const row = one<Row>(ctx.db, "SELECT * FROM accounts WHERE id = ?", id);
  if (!row) throw new UserError("This account is no longer connected.", 404);
  const usual = tidy(row.network, Object.fromEntries(Object.entries(raw).filter(([key]) => OPTIONS[row.network]?.some((f) => f.usual && (f.key === key || `${f.key}Name` === key)))));
  run(ctx.db, "UPDATE accounts SET usual = ? WHERE id = ?", usual && JSON.stringify(usual), id);
  audit(ctx, "user", "account.usual", { network: row.network });
  return getAccount(ctx, id)!;
}
/** Settings that come from a screen, a tool or the AI, in the form that the app keeps. */
export function tidy(network: string, raw: Record<string, unknown> | null | undefined): Options | null {
  try {
    return cleanOptions(network, raw);
  } catch (e) {
    if (e instanceof OptionProblem) throw new UserError(e.message);
    throw e;
  }
}

/** Choices that only the network knows, for example the boards. */
export async function choicesAt(ctx: Ctx, id: number, what: string): Promise<{ value: string; label: string }[]> {
  const account = getAccount(ctx, id);
  const c = account && connector(ctx, account.network);
  if (!account || !c) throw new UserError("This account is no longer connected.", 404);
  if (!c.choices || !OPTIONS[account.network]?.some((f) => f.from === what)) return [];
  return check(async () => c.choices!(connectorCtx(ctx, c, await freshCredentials(ctx, id)), what));
}

export function removeAccount(ctx: Ctx, id: number): void {
  const waiting = one<{ n: number }>(ctx.db, "SELECT COUNT(*) n FROM post_targets WHERE account_id = ? AND status IN ('queued', 'sending')", id)!.n;
  if (waiting) throw new UserError(`${waiting} approved ${waiting === 1 ? "post still uses" : "posts still use"} this account. Change or delete ${waiting === 1 ? "it" : "them"} first.`, 409);
  const row = one<Row>(ctx.db, "SELECT * FROM accounts WHERE id = ?", id);
  if (!row) throw new UserError("This account is no longer connected.", 404);
  // Without its tool, nobody knows what names the account.
  const c = connector(ctx, row.network);
  transaction(ctx.db, () => {
    if (c) run(ctx.db, "UPDATE post_targets SET sender = ? WHERE account_id = ?", markOf(ctx, c, ctx.vault.decryptJson<Credentials>(row.credentials), row.label), id);
    run(ctx.db, "DELETE FROM accounts WHERE id = ?", id);
  });
  audit(ctx, "user", "account.removed", { id });
}
