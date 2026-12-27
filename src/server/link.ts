import { createHash, randomBytes, randomInt } from "node:crypto";
import os from "node:os";
import { APP_VERSION } from "../shared/app.ts";
import { describeAccess, type ToolReport } from "../shared/tools.ts";
import { z } from "zod";
import { neverSent, siteUrl } from "./connectors/http.ts";
import { BUSINESS_ID, nameOf, shownName } from "./businesses.ts";
import { audit, type Ctx, getSettings, type Hub, UserError } from "./context.ts";
import { readPlace } from "./place.ts";
import { all, one, run } from "./db.ts";
import { readPackage } from "./tools/package.ts";
import type { ToolState } from "./tools/service.ts";

/**
 * Connects the computer, where tools are built and tried, with the server, where they work day and night.
 * The server shows a short code once. The computer exchanges it for a long key that only the two of them know.
 */
const CODE_MINUTES = 10;
const MAX_WRONG = 5;
const LETTERS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const sha = (t: string) => createHash("sha256").update(t).digest("hex");
/** Ten letters and numbers that nobody mixes up when reading them. */
export const makeCode = () => Array.from({ length: 10 }, () => LETTERS[randomInt(LETTERS.length)]).join("");
export const clean = (code: string) => code.toUpperCase().replace(/[^A-Z0-9]/g, "");

export interface Device { id: number; name: string; createdAt: number; seenAt: number | null }
export interface ServerLink { url: string; name: string; since: number }
interface SavedLink extends ServerLink { token: string }
export const bearer = (header: string | undefined): string | undefined => /^Bearer ([\w-]{20,100})$/.exec(header ?? "")?.[1];

/** The server's side. */
export class Devices {
  #ctx: Hub;
  #code: { hash: string; until: number; wrong: number } | null = null;

  constructor(hub: Hub) {
    this.#ctx = hub;
  }

  newCode(): { code: string; until: number } {
    const code = makeCode();
    const until = this.#ctx.now() + CODE_MINUTES * 60_000;
    this.#code = { hash: sha(code), until, wrong: 0 };
    return { code: `${code.slice(0, 5)}-${code.slice(5)}`, until };
  }

  list(): Device[] {
    return all<Device>(this.#ctx.db, "SELECT id, name, created_at AS createdAt, seen_at AS seenAt FROM devices ORDER BY id");
  }

  remove(id: number): void {
    if (run(this.#ctx.db, "DELETE FROM devices WHERE id = ?", id).changes) audit(this.#ctx, "user", "computer.disconnected", { id });
  }

  pair(input: { code: string; name: string }): { token: string } {
    const c = this.#code;
    // One answer for every reason, so that guessing teaches nothing. After five wrong tries the code is worthless.
    const no = new UserError("The code is not correct or has expired. Show a new one on your server, in Settings.", 403);
    if (!c || c.until < this.#ctx.now() || c.wrong >= MAX_WRONG) throw no;
    if (sha(clean(input.code)) !== c.hash) {
      c.wrong++;
      throw no;
    }
    this.#code = null;
    const token = randomBytes(32).toString("base64url");
    run(this.#ctx.db, "INSERT INTO devices (name, token, created_at) VALUES (?, ?, ?)", input.name.trim().slice(0, 80) || "Computer", sha(token), this.#ctx.now());
    audit(this.#ctx, "user", "computer.connected", { name: input.name });
    return { token };
  }

  /** Every request of the computer carries its key. Only a fingerprint of it is stored here. */
  check(header: string | undefined): Device {
    const token = bearer(header);
    const d = token && one<Device>(this.#ctx.db, "SELECT id, name, created_at AS createdAt, seen_at AS seenAt FROM devices WHERE token = ?", sha(token));
    if (!d) throw new UserError("This computer is not connected to the server any more.", 401);
    run(this.#ctx.db, "UPDATE devices SET seen_at = ? WHERE id = ?", this.#ctx.now(), d.id);
    return d;
  }
}

const text = z.string();
const optouts = z.array(z.object({ address: text, at: z.number(), source: text })).max(1_000_000);
const mail = z.object({ campaign: text, address: text, name: text, subject: text, status: text, error: text.nullable(), created_at: z.number(), sent_at: z.number().nullable(), token: text });
const options = z.object({ dailyEmails: z.number().int().min(1).max(50_000), schedules: z.record(text, z.object({ on: z.boolean(), askFirst: z.boolean(), at: text, weekday: z.number(), day: z.number() }).partial()) }).partial();
const state = z.object({ data: z.array(z.object({ name: text, id: text, value: text })), settings: z.record(text, text), options, mail: z.array(mail), optouts }).partial();
/** What the computer sends. `before` is the version it knows, so that a change made on the server is not lost. */
export const delivery = z.object({ business: z.object({ id: z.string().regex(BUSINESS_ID), name: z.string().max(200), timezone: z.string().max(80) }), package: z.object({ manifest: z.unknown(), code: text, tests: text }), access: z.array(text), note: text, before: text.nullable(), force: z.boolean(), state });
type Delivery = z.infer<typeof delivery>;

export async function receive(ctx: Ctx, d: Delivery): Promise<{ report: ToolReport; hash: string | null; needs: string[] }> {
  const p = readPackage(d.package);
  const access = describeAccess(p.manifest);
  // The owner approved a list on the computer. Here it is worked out again from the tool itself.
  if (JSON.stringify(access) !== JSON.stringify(d.access)) throw new UserError("The access list does not belong to this tool. Is one of the two apps older? Please update it.", 409);
  const now = ctx.tools!.currentHash(p.manifest.id);
  if (now && now !== d.before && !d.force) throw new UserError("This tool was changed on the server since the last time.", 409);
  const report = await ctx.tools!.install(p, d.note, d.state);
  return { report, hash: ctx.tools!.currentHash(p.manifest.id), needs: ctx.tools!.exists(p.manifest.id) ? ctx.tools!.detail(p.manifest.id).needs : [] };
}

/* The computer's side */

const saved = (ctx: Hub): SavedLink | null => {
  const row = one<{ value: string }>(ctx.db, "SELECT value FROM settings WHERE key = 'server'");
  return row ? ctx.vault.decryptJson<SavedLink>(row.value) : null;
};
export function serverLink(ctx: Hub): ServerLink | null {
  const s = saved(ctx);
  return s && { url: s.url, name: s.name, since: s.since };
}

/** The connection broke halfway. Nobody knows whether the server got it. */
export class NoAnswer extends UserError {}
/** The request never left this computer. */
export class Unreached extends UserError {}

async function ask(ctx: Hub, url: string, path: string, init: RequestInit, token?: string): Promise<Response> {
  try {
    return await ctx.fetch(`${url}${path}`, { ...init, redirect: "manual", signal: AbortSignal.timeout(280_000), headers: { ...(init.headers as Record<string, string>), ...(token && { authorization: `Bearer ${token}` }) } });
  } catch (e) {
    if (neverSent(e)) throw new Unreached(`Your server at ${url} does not answer. Is it running, and is the address correct?`, 502);
    throw new NoAnswer(`The connection to your server at ${url} broke.`, 502);
  }
}

function refuse(url: string, status: number, answer: { error?: string } | null): never {
  if (status === 409 && answer?.error) throw new UserError(answer.error, 409);
  if (answer?.error) throw new UserError(`Your server says: ${answer.error}`, 502);
  // What stands in front of the app answers with a page of its own while the app starts again.
  if (status >= 500) throw new NoAnswer(`Your server at ${url} has a problem right now.`, 502);
  throw new UserError(`At ${url} there is no Marketing Desk, or an old one.`, 502);
}

export async function call<T>(ctx: Hub, url: string, path: string, method: string, body?: unknown, token?: string): Promise<T> {
  const reply = await ask(ctx, url, path, { method, ...(body !== undefined && { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) }, token);
  const text = await reply.text().catch(() => null);
  if (text === null) throw new NoAnswer(`The connection to your server at ${url} broke.`, 502);
  let answer: (T & { error?: string }) | null = null;
  try {
    answer = JSON.parse(text) as T & { error?: string };
  } catch { /* a page of something else */ }
  if (reply.ok && answer) return answer;
  return refuse(url, reply.status, answer);
}

/** One part of a file, in either direction. */
export async function part(ctx: Hub, s: SavedLink, path: string, method: "GET" | "PUT", bytes?: Uint8Array<ArrayBuffer>): Promise<{ json(): Promise<unknown>; arrayBuffer(): Promise<ArrayBuffer> }> {
  const reply = await ask(ctx, s.url, path, { method, ...(bytes && { headers: { "content-type": "application/octet-stream" }, body: bytes }) }, s.token);
  const body = await reply.arrayBuffer().catch(() => {
    throw new NoAnswer(`The connection to your server at ${s.url} broke.`, 502);
  });
  const json = async () => JSON.parse(Buffer.from(body).toString("utf8")) as unknown;
  if (!reply.ok) refuse(s.url, reply.status, (await json().catch(() => null)) as { error?: string } | null);
  return { json, arrayBuffer: async () => body };
}

export async function connectServer(ctx: Hub, address: string, code: string): Promise<ServerLink> {
  let url: string;
  try {
    url = siteUrl(address).origin;
  } catch (e) {
    throw new UserError((e as Error).message);
  }
  // While this copy rests, it waits for one certain server. Another one would know nothing of the move.
  const p = readPlace(ctx);
  if ("url" in p && p.url !== url) throw new UserError(`Everything is on ${p.url}. Connect that server.`, 409);
  const { token } = await call<{ token: string; version: string }>(ctx, url, "/api/pair", "POST", { code, name: os.hostname(), version: APP_VERSION });
  const link: SavedLink = { url, name: new URL(url).host, since: ctx.now(), token };
  run(ctx.db, "INSERT INTO settings VALUES ('server', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", ctx.vault.encryptJson(link));
  audit(ctx, "user", "server.connected", { url });
  return serverLink(ctx)!;
}

export async function disconnectServer(ctx: Hub, businesses: Ctx[]): Promise<void> {
  const s = saved(ctx);
  if (!s) return;
  const away = businesses.filter((b) => b.tools?.list().some((t) => t.status === "moved"));
  if (away.length) throw new UserError(`Some tools${businesses.length > 1 ? ` of ${away.map((b) => shownName(nameOf(b))).join(", ")}` : ""} work on your server. Bring them back to this computer first, or delete them here.`, 409);
  // If the server is gone, the connection can still be removed here.
  await call(ctx, s.url, "/api/device", "DELETE", undefined, s.token).catch(() => undefined);
  run(ctx.db, "DELETE FROM settings WHERE key = 'server'");
  audit(ctx, "user", "server.disconnected", { url: s.url });
}

export const need = (ctx: Hub): SavedLink => {
  const s = saved(ctx);
  if (!s) throw new UserError("Connect your server first, in Settings.", 409);
  return s;
};

/** Sends the version in use to the server. It is switched off here only after the server tested it and switched it on. */
export async function sendTool(ctx: Ctx, id: string, o: { withData: boolean; force: boolean }): Promise<{ report: ToolReport; needs: string[] }> {
  const s = need(ctx.hub);
  const tools = ctx.tools!;
  const d = tools.detail(id);
  if (d.version === null) throw new UserError("Try this tool and press Keep first.", 409);
  if (d.status === "off") throw new UserError("This tool is switched off. Switch it on first.", 409);
  const waiting = tools.busyMail(id);
  if (waiting) throw new UserError(`${waiting} ${waiting === 1 ? "email is" : "emails are"} still waiting to be sent from this computer. Let them finish or stop them first.`, 409);
  const { manifest, code, tests } = tools.source(id, false);
  const all = tools.exportState(id);
  // The list of people who said stop always travels along.
  const first = d.status !== "moved";
  const state: Partial<ToolState> = first && o.withData ? all : { optouts: all.optouts };
  // From here on it is off on this computer. If the answer gets lost, it may already work there, and it must never work in both places.
  tools.setStatus(id, "moved");
  let r: { report: ToolReport; hash: string | null; needs: string[] };
  try {
    r = await call(ctx.hub, s.url, "/api/device/tools", "POST", {
      business: { id: ctx.business, name: nameOf(ctx), timezone: getSettings(ctx).timezone },
      package: { manifest, code, tests }, access: describeAccess(manifest), note: d.versions.find((v) => v.version === d.version)?.note ?? "", before: tools.serverHash(id), force: o.force, state,
  } satisfies Delivery, s.token);
  } catch (e) {
    if (e instanceof NoAnswer) throw new UserError(`${e.message} The tool may already work there, so it is switched off here. Send it again, or bring it back.`, 502);
    tools.setStatus(id, d.status as "on" | "moved");
    throw e;
  }
  if (r.report.ok) tools.serverHash(id, r.hash);
  else tools.setStatus(id, d.status as "on" | "moved");
  return { report: r.report, needs: r.needs };
}

/** Back to this computer, with everything that happened on the server. There it is switched off first, so it never works in both places. */
export async function bringBack(ctx: Ctx, id: string): Promise<void> {
  const s = need(ctx.hub);
  const tools = ctx.tools!;
  if (tools.detail(id).status !== "moved") throw new UserError("This tool already works on this computer.", 409);
  const state = await call<ToolState>(ctx.hub, s.url, `/api/device/tools/${id}/return`, "POST", { business: ctx.business }, s.token);
  tools.importState(id, state);
  tools.setStatus(id, "on");
}

/** The server's part of it. */
export function handBack(ctx: Ctx, id: string): ToolState {
  const tools = ctx.tools!;
  if (!tools.exists(id)) throw new UserError("This tool is not on the server.", 404);
  const waiting = tools.busyMail(id);
  if (waiting) throw new UserError(`${waiting} ${waiting === 1 ? "email is" : "emails are"} still waiting there. Let them finish or stop them first.`, 409);
  tools.setStatus(id, "off", "computer");
  return tools.exportState(id);
}
