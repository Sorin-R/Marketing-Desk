import { createPublicKey, type JsonWebKeyInput, randomUUID, verify } from "node:crypto";
import { APP_NAME } from "../../shared/app.ts";
import type { AiAccount } from "../../shared/types.ts";
import { challenge } from "../connectors/oauth.ts";
import { type Hub, UserError } from "../context.ts";
import { all, one, run } from "../db.ts";
import { LlmError } from "./errors.ts";

/*
 * "Sign in with ChatGPT" for apps that people install themselves, as OpenAI describes it on developers.openai.com/siwc (read on 27 December 2026).
 * The user's own ChatGPT plan pays for the answers. The app has no secret and no key of its own: OpenAI gives every sign-in its own client ID.
 */
const HOME = "https://auth.openai.com";
const TOKEN = `${HOME}/api/accounts/oauth/token`;
const API = "https://api.openai.com/v1";
/** The permission that lets the plan pay. A sign-in is possible without it. */
const PLAN = "chatgpt.tokens.use.direct";
const SCOPES = `openid profile email offline_access resource.invoke ${PLAN}`;
const NEWCOMER = "dynamic_agent_client";
/** The longest answer takes five minutes, so a key must last at least that long. */
const EARLY = 6 * 60_000;
const CLOCK = 5 * 60;
const ENDED = "Your ChatGPT sign-in has ended. Open Settings, AI models, and press Sign in again.";
/** After these the saved keys are worth nothing. Everything else can pass by itself. */
const OVER = new Set(["invalid_grant", "invalid_refresh_token", "token_expired", "refresh_token_expired", "refresh_token_invalidated", "refresh_token_reused"]);

interface Keys { access?: string; ends?: number; refresh?: string; /** Tells OpenAI at the next sign-in who it was. */ id?: string; /** The user did not allow the use of the plan. */ declined?: boolean }
interface Row { id: number; who: string; subject: string; client: string; keys: string | null }
interface Answer { access_token?: string; refresh_token?: string; id_token?: string; expires_in?: number; scope?: string; error?: string | { code?: string; message?: string }; error_description?: string }

const row = (hub: Hub, id: number): Row => {
  const r = one<Row>(hub.db, "SELECT * FROM ai_accounts WHERE id = ?", id);
  if (!r) throw new UserError("This ChatGPT account is not saved here any more. Sign in again.", 409);
  return r;
};
const keysOf = (hub: Hub, r: Row): Keys => (r.keys ? (JSON.parse(hub.vault.decrypt(r.keys)) as Keys) : {});
const save = (hub: Hub, id: number, keys: Keys): void => void run(hub.db, "UPDATE ai_accounts SET keys = ? WHERE id = ?", hub.vault.encrypt(JSON.stringify(keys)), id);

export function accounts(hub: Hub): AiAccount[] {
  const rows = all<Row>(hub.db, "SELECT * FROM ai_accounts ORDER BY id");
  // One email address can stand for a private plan and for one at work.
  return rows.map((r, i) => {
    const same = rows.filter((x) => x.who === r.who);
    return { id: r.id, who: same.length > 1 ? `${r.who} (${rows.slice(0, i + 1).filter((x) => x.who === r.who).length})` : r.who, signedIn: !!keysOf(hub, r).refresh };
  });
}

/** This installation, for OpenAI. Each place has its own, so it does not travel to a server. */
function host(hub: Hub): string {
  run(hub.db, "INSERT OR IGNORE INTO settings VALUES ('chatgpt', ?)", JSON.stringify({ host: `urn:uuid:${randomUUID()}` }));
  return (JSON.parse(one<{ value: string }>(hub.db, "SELECT value FROM settings WHERE key = 'chatgpt'")!.value) as { host: string }).host;
}

export interface Attempt { state: string; nonce: string; verifier: string; back: string; /** Signs in to a saved account again. */ account?: number }

/** The page at OpenAI on which the user says yes. */
export function signInPage(hub: Hub, o: Attempt): string {
  const known = o.account === undefined ? null : row(hub, o.account);
  const keys = known && keysOf(hub, known);
  return `${HOME}/api/accounts/authorize?${new URLSearchParams({
    ...(known ? { client_id: known.client, ...(keys?.id && { id_token_hint: keys.id }), ...(known.who.includes("@") && { login_hint: known.who }), ...(keys?.declined && { prompt: "consent" }) } : { client_id: NEWCOMER, agent_name_hint: APP_NAME }),
    ext_agent_host_id: host(hub), response_type: "code", redirect_uri: o.back, scope: SCOPES, resource: API,
    state: o.state, nonce: o.nonce, code_challenge_method: "S256", code_challenge: challenge(o.verifier),
  })}`;
}

async function post(hub: Hub, address: string, form: Record<string, string>): Promise<{ status: number; body: Answer }> {
  const r = await hub.fetch(address, { method: "POST", redirect: "error", signal: AbortSignal.timeout(30_000), headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" }, body: new URLSearchParams(form).toString() });
  const text = await r.text();
  try {
    return { status: r.status, body: (JSON.parse(text) ?? {}) as Answer };
  } catch {
    return { status: r.status, body: {} };
  }
}
const codeOf = (a: Answer): string => (typeof a.error === "string" ? a.error : a.error?.code ?? "");

interface Who { sub: string; email?: string; name?: string }
/** Whether OpenAI itself wrote this, for this app and for this one sign-in. */
async function readIdentity(hub: Hub, token: string, client: string, nonce: string): Promise<Who> {
  const [head = "", body = "", seal = ""] = token.split(".");
  const part = (s: string) => JSON.parse(Buffer.from(s, "base64url").toString()) as Record<string, unknown>;
  const { alg, kid } = part(head);
  const list = (await (await hub.fetch(`${HOME}/.well-known/jwks.json`, { redirect: "error", signal: AbortSignal.timeout(15_000) })).json()) as { keys?: (JsonWebKeyInput["key"] & { kid?: string; kty?: string })[] };
  const key = list.keys?.find((k) => k.kid === kid && k.kty === "RSA");
  if (alg !== "RS256" || !key || !verify("RSA-SHA256", Buffer.from(`${head}.${body}`), createPublicKey({ key, format: "jwk" }), Buffer.from(seal, "base64url"))) throw new Error("The seal of the ID token is wrong.");
  const said = part(body), now = hub.now() / 1000;
  const forWhom = [said.aud].flat();
  if (said.iss !== HOME || !forWhom.includes(client) || ((forWhom.length > 1 || said.azp !== undefined) && said.azp !== client)) throw new Error("The ID token is for somebody else.");
  if (typeof said.exp !== "number" || said.exp < now - CLOCK) throw new Error("The ID token is too old. The clock of this computer may be wrong.");
  if (said.nonce !== nonce || typeof said.sub !== "string" || !said.sub) throw new Error("The ID token belongs to another sign-in.");
  return { sub: said.sub, ...(typeof said.email === "string" && { email: said.email }), ...(typeof said.name === "string" && { name: said.name }) };
}

/** The user is back from OpenAI. account: the saved one. problem: they signed in, but the plan cannot be used. */
export async function finishSignIn(hub: Hub, o: Attempt, words: URLSearchParams): Promise<{ account: number; first: boolean; problem?: string }> {
  const known = o.account === undefined ? null : row(hub, o.account);
  const given = words.get("client_id");
  const client = known?.client ?? given ?? "";
  if (!client || client === NEWCOMER || !/^[\w.-]{4,200}$/.test(client) || (known && given && given !== known.client)) throw new UserError("ChatGPT did not finish the sign-in. Start it again.");
  let r: Awaited<ReturnType<typeof post>>;
  try {
    r = await post(hub, TOKEN, { grant_type: "authorization_code", client_id: client, code: words.get("code") ?? "", code_verifier: o.verifier, redirect_uri: o.back, resource: API });
  } catch (e) {
    console.error("Signing in to ChatGPT:", e);
    throw new UserError("ChatGPT could not be reached. Check your internet connection and start again.");
  }
  const a = r.body;
  if (r.status !== 200 || !a.id_token) throw new UserError(`ChatGPT did not finish the sign-in. Start it again.${codeOf(a) && ` It said: ${codeOf(a).slice(0, 100)}.`}`);
  let who: Who;
  try {
    who = await readIdentity(hub, a.id_token, client, o.nonce);
  } catch (e) {
    console.error("The answer of the ChatGPT sign-in:", e);
    throw new UserError(`The answer from ChatGPT could not be trusted, so nothing was saved. Start again.${/clock/.test(String(e)) ? " Check the date and time of this computer first." : ""}`);
  }
  const before = known ?? one<Row>(hub.db, "SELECT * FROM ai_accounts WHERE client = ?", client) ?? null;
  if (before && before.subject !== who.sub) {
    if (a.refresh_token) await revoke(hub, client, a.refresh_token);
    throw new UserError(`You signed in with another ChatGPT account. This one belongs to ${before.who}. To use the other account, choose "Another ChatGPT account".`);
  }
  const allowed = (a.scope ?? words.get("scope") ?? "").split(/[\s+]+/).includes(PLAN) && !!a.access_token && !!a.refresh_token;
  const name = who.email ?? who.name ?? "ChatGPT account";
  const id = before?.id ?? run(hub.db, "INSERT INTO ai_accounts (who, subject, client, created_at) VALUES (?, ?, ?, ?)", name, who.sub, client, hub.now()).id;
  if (!allowed) {
    if (a.refresh_token) await revoke(hub, client, a.refresh_token);
    save(hub, id, { id: a.id_token, declined: true });
    return { account: id, first: false, problem: `You signed in, but you did not allow ${APP_NAME} to use your ChatGPT plan. Start again and allow it, or use an API key from OpenAI instead.` };
  }
  // The new keys replace the old ones, and nobody can use those any more.
  const old = before ? keysOf(hub, before).refresh : undefined;
  run(hub.db, "UPDATE ai_accounts SET who = ? WHERE id = ?", name, id);
  save(hub, id, { access: a.access_token, ends: hub.now() + (a.expires_in ?? 3_600) * 1000, refresh: a.refresh_token, id: a.id_token });
  if (old && old !== a.refresh_token) await revoke(hub, client, old);
  return { account: id, first: !before };
}

/** Two businesses can ask at the same moment, and every renewal makes the last key worthless. So there is only one at a time. */
const renewing = new WeakMap<Hub, Map<number, Promise<string>>>();

/** The key for the next request. refused: the one that was just turned down. */
export function accessKey(hub: Hub, id: number, refused?: string): Promise<string> {
  const r = one<Row>(hub.db, "SELECT * FROM ai_accounts WHERE id = ?", id);
  const keys = r ? keysOf(hub, r) : {};
  if (!r || !keys.refresh) return Promise.reject(new LlmError("auth", "", ENDED));
  if (keys.access && keys.access !== refused && (keys.ends ?? 0) - hub.now() > EARLY) return Promise.resolve(keys.access);
  const mine = renewing.get(hub) ?? new Map<number, Promise<string>>();
  renewing.set(hub, mine);
  const going = mine.get(id) ?? renew(hub, r, keys, refused).finally(() => mine.delete(id));
  mine.set(id, going);
  return going;
}

async function renew(hub: Hub, r: Row, keys: Keys, refused?: string): Promise<string> {
  // It ends soon, but it still works. Better than nothing while OpenAI cannot be reached.
  const still = keys.access && keys.access !== refused && (keys.ends ?? 0) > hub.now() + 30_000 ? keys.access : null;
  let a: Awaited<ReturnType<typeof post>>;
  try {
    a = await post(hub, TOKEN, { grant_type: "refresh_token", client_id: r.client, refresh_token: keys.refresh!, resource: API });
  } catch (e) {
    if (still) return still;
    throw new LlmError("network", String((e as Error).message).slice(0, 300), "ChatGPT could not be reached. Check your internet connection.");
  }
  const { body } = a, code = codeOf(body);
  // Somebody signed out or signed in again in the meantime. That counts.
  const now = one<Row>(hub.db, "SELECT * FROM ai_accounts WHERE id = ?", r.id);
  const untouched = now?.keys === r.keys;
  if (a.status === 200 && body.access_token) {
    if (untouched) save(hub, r.id, { access: body.access_token, ends: hub.now() + (body.expires_in ?? 3_600) * 1000, refresh: body.refresh_token ?? keys.refresh, id: body.id_token ?? keys.id });
    return body.access_token;
  }
  if (OVER.has(code)) {
    if (untouched) save(hub, r.id, { id: keys.id });
    throw new LlmError("auth", code, ENDED);
  }
  if (still) return still;
  throw new LlmError(a.status >= 500 || a.status === 429 ? "server" : "auth", `${a.status} ${code}`.trim(), a.status >= 500 || a.status === 429 ? "ChatGPT has a problem on its side. Try again later." : ENDED);
}

/** True: OpenAI has confirmed that the key is worth nothing any more. */
async function revoke(hub: Hub, client: string, refresh: string): Promise<boolean> {
  for (let i = 0; i < 2; i++) {
    try {
      const r = await post(hub, `${HOME}/api/accounts/oauth/revoke`, { token: refresh, token_type_hint: "refresh_token", client_id: client });
      if (r.status === 200) return true;
      if (r.status < 500) return false;
    } catch { /* the second try follows */ }
  }
  return false;
}

/** The keys go. Who it was stays, because OpenAI wants the same account to come back under the same client ID. */
export async function signOut(hub: Hub, id: number): Promise<boolean> {
  const r = row(hub, id), { refresh } = keysOf(hub, r);
  run(hub.db, "UPDATE ai_accounts SET keys = NULL WHERE id = ?", id);
  return refresh ? revoke(hub, r.client, refresh) : true;
}
