import { createHash } from "node:crypto";
import { type ConnectorCtx, type Credentials, PublishError } from "./types.ts";

/** What networks answer when the user has signed in there. All of them use the same form (OAuth 2.0). */
export interface KeyAnswer {
  access_token: string;
  refresh_token?: string;
  expires_in?: number;
  /** The same thing under two names. */
  refresh_expires_in?: number;
  refresh_token_expires_in?: number;
  scope?: string;
  open_id?: string;
}

/** Goes out in the open. Only who knows the verifier can use the code that comes back. */
export const challenge = (verifier: string, form: "base64url" | "hex" = "base64url"): string => createHash("sha256").update(verifier).digest(form);

/** The network's own words, without the keys of the user in them. */
export const heard = (ctx: ConnectorCtx, words: unknown): string =>
  ["token", "refresh", "secret"].reduce((text, k) => (ctx.creds[k] ? text.replaceAll(ctx.creds[k], "[hidden]") : text), String(words ?? "")).slice(0, 300);
export const quote = (name: string, said: string): string => said && ` ${name} said: ${said.replace(/[^.!?]$/, "$&.")}`;

const REFUSALS = [400, 401, 403, 404, 429, 500, 502, 503, 504];

async function ask(ctx: ConnectorCtx, name: string, address: string, form: Record<string, string>, basic: boolean): Promise<KeyAnswer> {
  const { id = "", secret = "" } = ctx.creds;
  const reply = await ctx.http(address, {
    method: "POST", accept: REFUSALS, body: new URLSearchParams(form).toString(),
    headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json", ...(basic && { authorization: `Basic ${Buffer.from(`${id}:${secret}`).toString("base64")}` }) },
  });
  // Pinterest says this also when a key of the app is wrong (seen on 24 December 2026).
  if (reply.status >= 500) throw new PublishError("retry", `${name} has a problem on its side. If this comes again, copy the two keys of your app once more.`);
  const answer = reply.json<Partial<KeyAnswer> & { error?: string; error_description?: string; message?: string }>();
  if (reply.status < 400 && answer.access_token) return answer as KeyAnswer;
  if (reply.status === 429) throw new PublishError("retry", `${name} asks to slow down.`, Number(reply.headers.get("retry-after")) * 1000 || null);
  const said = heard(ctx, answer.error_description ?? answer.message ?? answer.error);
  const tail = quote(name, said);
  const problem = form.grant_type === "refresh_token"
    ? Object.assign(new PublishError("fatal", `${name} no longer accepts the saved sign-in. Open Channels, press Connect again and sign in once more.${tail}`), { login: true })
    : new PublishError("fatal", answer.error === "invalid_client" || answer.error === "unauthorized_client" || reply.status === 401
      ? `${name} does not accept the two keys of your app. Copy both again.${tail}`
      : `${name} did not finish the sign-in. Start it again.${tail}`);
  throw Object.assign(problem, { code: answer.error ?? reply.status, said });
}

/** What the app saves: when the short key ends, and how to get the next one. */
function keep(ctx: ConnectorCtx, name: string, a: KeyAnswer): Credentials {
  const refresh = a.refresh_token ?? ctx.creds.refresh;
  if (!refresh) throw new PublishError("fatal", `${name} gave a key that ends soon, and nothing to renew it with. Sign in again, and allow everything it asks for.`);
  const now = ctx.now();
  const lasts = a.refresh_expires_in ?? a.refresh_token_expires_in;
  return { ...ctx.creds, token: a.access_token, refresh, since: String(now), ends: String(now + (a.expires_in ?? 3_600) * 1000), ...(lasts && { until: String(now + lasts * 1000) }) };
}

/** One network's place for keys. */
export function keyPlace(o: { name: string; address: string; basic?: boolean; form?: (creds: Credentials) => Record<string, string> }) {
  const get = async (ctx: ConnectorCtx, form: Record<string, string>) => {
    const answer = await ask(ctx, o.name, o.address, { ...o.form?.(ctx.creds), ...form }, !!o.basic);
    return { answer, creds: keep(ctx, o.name, answer) };
  };
  return {
    first: (ctx: ConnectorCtx, code: string, back: string, verifier?: string) => get(ctx, { grant_type: "authorization_code", code, redirect_uri: back, ...(verifier && { code_verifier: verifier }) }),
    renew: async (ctx: ConnectorCtx): Promise<Credentials> => (await get(ctx, { grant_type: "refresh_token", refresh_token: ctx.creds.refresh! })).creds,
  };
}

/** The address of a sign-in page. */
export const signInPage = (address: string, values: Record<string, string>): string => `${address}?${new URLSearchParams(values)}`;
