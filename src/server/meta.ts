import { randomUUID } from "node:crypto";
import type { Context, Hono } from "hono";
import { z } from "zod";
import { META_DELETE, META_INBOX, META_PERMISSIONS, META_RESULTS } from "../shared/meta.ts";
import type { MetaConnected, MetaFound, MetaPage } from "../shared/types.ts";
import { accountsWith, connectAccount } from "./accounts.ts";
import { createHttp, type Http } from "./connectors/http.ts";
import { GRAPH, graph, MetaProblem } from "./connectors/meta.ts";
import { PublishError } from "./connectors/types.ts";
import { type Ctx, UserError } from "./context.ts";
import { run } from "./db.ts";

interface Found {
  at: number;
  scopes: string[] | null;
  pages: { id: string; name: string; token: string; instagram: { id: string; name: string } | null }[];
}
const KEEP = 30 * 60_000;
/** Older Pages say CREATE_CONTENT or MANAGE, newer ones PROFILE_PLUS_CREATE_CONTENT or PROFILE_PLUS_FULL_CONTROL. */
const MAY_POST = /CREATE_CONTENT$|(^|_)MANAGE$|FULL_CONTROL$/;

/**
 * Turns the three things the user copies from Meta into lasting keys for their Pages.
 * The app secret and the user's own key are used here once and then forgotten. Page keys wait
 * in memory until the user has chosen, and never go to the browser.
 */
export class Meta {
  #ctx: Ctx;
  #found = new Map<string, Found>();

  constructor(ctx: Ctx) {
    this.#ctx = ctx;
  }

  async find(input: { appId: string; appSecret: string; token: string }): Promise<MetaFound> {
    const { appId, appSecret } = input;
    const http = createHttp({ fetch: this.#ctx.fetch, hosts: [new URL(GRAPH).host], creds: input, secretKeys: ["appSecret", "token"] });
    try {
      // From a long one, Meta makes Page keys that have no end date.
      const long = await lastingKey(http, input);
      const about = await graph<{ data?: { scopes?: string[] } }>(http, `${appId}|${appSecret}`, `debug_token?${new URLSearchParams({ input_token: long.access_token })}`).catch(() => null);
      const has = about?.data?.scopes;
      const missing = has ? [...META_PERMISSIONS, ...META_RESULTS, ...META_DELETE, ...META_INBOX].filter((p) => !has.includes(p)) : [];
      const withInstagram = !missing.includes("instagram_basic");
      interface Answer { data?: { id: string; name: string; access_token?: string; tasks?: string[]; instagram_business_account?: { id: string; username?: string } }[] }
      const { data = [] } = await graph<Answer>(http, long.access_token, `me/accounts?limit=100&fields=id,name,access_token,tasks${withInstagram ? ",instagram_business_account{id,username}" : ""}`);
      const pages = data.filter((p) => p.access_token);
      if (!pages.length) throw new UserError(missing.includes("pages_show_list")
        ? "The key does not have the permission pages_show_list. Add it in the Graph API Explorer and generate a new key."
        : "Meta found no Page for this key. When you generate the key, Facebook asks which Pages the app may use: tick yours there. Personal profiles do not count as Pages.");
      const seen = { facebook: accountsWith(this.#ctx, "facebook", "page"), instagram: accountsWith(this.#ctx, "instagram", "account") };
      const list = pages.map((p) => ({
        id: p.id, name: p.name, token: p.access_token!, canPost: !p.tasks || p.tasks.some((t) => MAY_POST.test(t)),
        instagram: p.instagram_business_account ? { id: p.instagram_business_account.id, name: p.instagram_business_account.username ? `@${p.instagram_business_account.username}` : "Instagram account" } : null,
      }));
      const ticket = randomUUID();
      this.#forget();
      this.#found.set(ticket, { at: this.#ctx.now(), scopes: has ?? null, pages: list });
      return {
        ticket, missing,
        pages: list.map(({ token: _, ...p }): MetaPage => ({ ...p, connected: [...(seen.facebook.has(p.id) ? (["facebook"] as const) : []), ...(p.instagram && seen.instagram.has(p.instagram.id) ? (["instagram"] as const) : [])] })),
      };
    } catch (e) {
      if (e instanceof PublishError) throw new UserError(e.message);
      throw e;
    }
  }

  async connect(ticket: string, choices: { page: string; facebook: boolean; instagram: boolean }[]): Promise<MetaConnected> {
    this.#forget();
    const found = this.#found.get(ticket);
    if (!found) throw new UserError("This took longer than 30 minutes. Press Find my Pages again.", 409);
    const out: MetaConnected = { accounts: [], problems: [] };
    const add = async (network: string, name: string, fields: Record<string, string>) => {
      try {
        const account = await connectAccount(this.#ctx, network, fields);
        run(this.#ctx.db, "UPDATE accounts SET scopes = ? WHERE id = ?", found.scopes && JSON.stringify(found.scopes), account.id);
        out.accounts.push(account);
      } catch (e) {
        if (!(e instanceof UserError)) throw e;
        out.problems.push(`${name}: ${e.message}`);
      }
    };
    for (const c of choices) {
      const page = found.pages.find((p) => p.id === c.page);
      if (!page) throw new UserError("This Page was not in the list. Press Find my Pages again.");
      if (c.facebook) await add("facebook", page.name, { page: page.id, token: page.token });
      if (c.instagram && page.instagram) await add("instagram", page.instagram.name, { account: page.instagram.id, page: page.id, token: page.token });
    }
    if (!out.problems.length) this.#found.delete(ticket);
    return out;
  }

  #forget(): void {
    for (const [k, v] of this.#found) if (this.#ctx.now() - v.at > KEEP) this.#found.delete(k);
  }
}

/** Meta's own words here are written for programmers. */
/** The copied key lasts an hour or two. This one lasts about 60 days. */
export function lastingKey(http: Http, { appId, appSecret, token }: { appId: string; appSecret: string; token: string }): Promise<{ access_token: string; expires_in?: number }> {
  if (!/^\d{5,25}$/.test(appId)) throw new UserError("The App ID contains only digits. Copy it again from App settings, Basic.");
  return graph<{ access_token: string; expires_in?: number }>(http, token, `oauth/access_token?${new URLSearchParams({ grant_type: "fb_exchange_token", client_id: appId, client_secret: appSecret, fb_exchange_token: token })}`).catch((e: unknown) => { throw explain(e); });
}

function explain(e: unknown): unknown {
  if (!(e instanceof MetaProblem)) return e;
  if (/client secret/i.test(e.said)) return new UserError("The App secret is not right. Copy it again from App settings, Basic.");
  if (e.code === 101 || /client[_ ]id|validating application/i.test(e.said)) return new UserError("Meta does not know this App ID. Copy it again from App settings, Basic.");
  if (e.code === 190) return new UserError("Meta does not accept this access token. It works for only an hour or two, and only with the app it was made for. In the Graph API Explorer, choose your app, generate a new one and copy it.");
  return e;
}

export function metaRoutes(app: Hono<any>, ctx: Ctx, read: <T extends z.ZodType>(c: Context, schema: T) => Promise<z.infer<T>>): void {
  const meta = new Meta(ctx);
  const text = (label: string) => z.string().trim().min(1, `Fill in: ${label}.`).max(2_000);
  app.post("/api/meta/find", async (c) => c.json(await meta.find(await read(c, z.object({ appId: text("App ID"), appSecret: text("App secret"), token: text("Access token") })))));
  app.post("/api/meta/connect", async (c) => {
    const { ticket, choices } = await read(c, z.object({ ticket: z.string().max(60), choices: z.array(z.object({ page: z.string().max(30), facebook: z.boolean(), instagram: z.boolean() })).min(1).max(100) }));
    return c.json(await meta.connect(ticket, choices));
  });
}
