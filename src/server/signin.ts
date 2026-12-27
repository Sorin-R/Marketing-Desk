import { randomBytes, randomUUID } from "node:crypto";
import type { Context, Hono } from "hono";
import { z } from "zod";
import { APP_NAME } from "../shared/app.ts";
import type { Account, ConnectorField, SignInView } from "../shared/types.ts";
import { accountCredentials, accountsWith, check, clean, connectorCtx, listAccounts, saveAccount } from "./accounts.ts";
import { connector } from "./connectors/index.ts";
import type { Connector, Credentials, SignIn } from "./connectors/types.ts";
import { type Ctx, UserError } from "./context.ts";
import type { Env } from "./env.ts";
import { page } from "./tools/routes.ts";

type Network = Connector & { signIn: SignIn };
interface Open {
  at: number;
  network: string;
  /** Comes back with the user, and works once. Nobody else can know it. */
  state: string;
  verifier: string;
  back: string;
  stage: "waiting" | "working" | "asking" | "done" | "failed";
  /** The two keys of the user's own app, and later the keys of the account too. They never go to the browser. */
  creds: Credentials;
  who?: string;
  fields?: ConnectorField[];
  account?: Account;
  error?: string;
}
const KEEP = 30 * 60_000;
const OVER = "This sign-in took longer than 30 minutes. Start it again.";

/** The address that the user enters at the network. It has to be exactly the same there and here. */
export const backTo = (env: Env, c: Pick<Connector, "network"> & { signIn: SignIn }): string =>
  `${env.mode === "server" && env.publicUrl && !c.signIn.local ? env.publicUrl : `http://${c.signIn.host ?? "127.0.0.1"}:${env.port}`}/connect/${c.network}`;

/**
 * Signs in on the network's own page. The user opens it from here, says yes there, and the network sends them back
 * with a code that this app swaps for keys. What waits in between is kept only in memory.
 */
export class SignIns {
  #ctx: Ctx;
  #open = new Map<string, Open>();

  constructor(ctx: Ctx) {
    this.#ctx = ctx;
  }

  start(network: string, typed: Record<string, unknown>): { ticket: string; address: string } {
    const c = this.#network(network);
    const app = this.#app(c, typed);
    const o: Open = { at: this.#ctx.now(), network, state: randomBytes(24).toString("base64url"), verifier: randomBytes(48).toString("base64url"), back: backTo(this.#ctx.env, c), stage: "waiting", creds: app };
    this.#forget();
    const ticket = randomUUID();
    this.#open.set(ticket, o);
    return { ticket, address: c.signIn.page({ id: app.id! }, o) };
  }

  /** Whether this one-time word was given out here. */
  knows(state: string | null): boolean {
    this.#forget();
    return [...this.#open.values()].some((o) => o.state === state);
  }

  look(ticket: string): SignInView {
    const { stage, who, fields, account, error } = this.#find(ticket);
    return { ticket, stage: stage === "working" ? "waiting" : stage, who, fields, account, error };
  }

  /** The network sent the user back. Opened by the browser without a session, so only the one-time words in the address count. */
  async returned(network: string, words: URLSearchParams): Promise<Open> {
    this.#forget();
    const state = words.get("state");
    const o = [...this.#open.values()].find((x) => x.network === network && x.state === state);
    if (!o) throw new UserError(`This sign-in is over, or it was started somewhere else. Go back to ${APP_NAME} and start it again.`);
    // The page was loaded a second time.
    if (o.stage !== "waiting") return o;
    const c = this.#network(network);
    const code = words.get("code");
    if (!code) {
      const said = words.get("error_description") ?? words.get("error") ?? "";
      this.#fail(o, /denied|cancel/i.test(`${words.get("error")} ${said}`) ? `You did not allow it on the page of ${c.name}. Start again when you want to.` : `${c.name} did not finish the sign-in.${said && ` It said: ${said.slice(0, 300)}`}`);
      return o;
    }
    // From here on the code is used up, whatever happens.
    o.stage = "working";
    try {
      const creds = await check(() => c.signIn.keys(this.#cx(c, o.creds), { code, back: o.back, verifier: o.verifier }));
      if (c.signIn.ask) {
        const { who, fields } = await check(() => c.signIn.ask!(this.#cx(c, creds)));
        const before = this.#before(c, creds);
        Object.assign(o, { creds, who, stage: "asking", fields: fields.map((f) => (before[f.key] !== undefined && (!f.options || f.options.some((x) => x.value === before[f.key])) ? { ...f, value: before[f.key] } : f)) });
      } else Object.assign(o, { account: await saveAccount(this.#ctx, c, creds), stage: "done", creds: {} });
    } catch (e) {
      this.#fail(o, e instanceof UserError ? e.message : "Something went wrong inside the app. The details are in its log.");
      if (!(e instanceof UserError)) console.error(`Signing in to ${network} failed unexpectedly:`, e);
    }
    return o;
  }

  /** When the browser could not open the last page, for example because the app runs on a server: the user copies its address. */
  async paste(ticket: string, address: string): Promise<SignInView> {
    const o = this.#find(ticket);
    const text = address.trim();
    const words = URL.canParse(text) ? new URL(text).searchParams : null;
    if (!words?.has("state") || !(words.has("code") || words.has("error"))) throw new UserError("This is not the address of the last page. Copy everything that the address line of your browser shows after you said yes.");
    if (words.get("state") !== o.state) throw new UserError("This address belongs to another sign-in. Open the sign-in page once more from here.");
    await this.returned(o.network, words);
    return this.look(ticket);
  }

  async answer(ticket: string, input: Record<string, unknown>): Promise<SignInView> {
    const o = this.#find(ticket);
    if (o.stage !== "asking") throw new UserError("This sign-in is not waiting for an answer. Start it again.", 409);
    const c = this.#network(o.network);
    const answers = clean(o.fields!, input);
    const creds = c.signIn.settle ? await check(() => c.signIn.settle!(this.#cx(c, o.creds), answers)) : { ...o.creds, ...answers };
    Object.assign(o, { account: await saveAccount(this.#ctx, c, creds), stage: "done", creds: {}, fields: undefined });
    return this.look(ticket);
  }

  #cx = (c: Connector, creds: Credentials) => connectorCtx(this.#ctx, c, creds);
  #fail(o: Open, error: string): void {
    Object.assign(o, { stage: "failed", error, creds: {} });
  }

  #network(network: string): Network {
    const c = connector(this.#ctx, network);
    if (!c?.signIn) throw new UserError("This network needs no sign-in on its own page.", 404);
    return c as Network;
  }

  /** Who connects again need not look for the two keys. */
  #app(c: Network, typed: Record<string, unknown>): Credentials {
    const empty = c.fields.every((f) => !String(typed[f.key] ?? "").trim());
    const saved = empty && listAccounts(this.#ctx).find((a) => a.network === c.network);
    if (!saved) return clean(c.fields, typed);
    const creds = accountCredentials(this.#ctx, saved.id);
    return Object.fromEntries(c.fields.flatMap((f) => (creds[f.key] ? [[f.key, creds[f.key]!]] : [])));
  }

  /** What was answered the last time this account was connected. */
  #before(c: Network, creds: Credentials): Credentials {
    const key = c.identity?.[0];
    const id = key && creds[key] ? accountsWith(this.#ctx, c.network, key).get(creds[key]) : undefined;
    return id === undefined ? {} : accountCredentials(this.#ctx, id);
  }

  #find(ticket: string): Open {
    this.#forget();
    const o = this.#open.get(ticket);
    if (!o) throw new UserError(OVER, 409);
    return o;
  }
  #forget(): void {
    for (const [k, o] of this.#open) if (this.#ctx.now() - o.at > KEEP) this.#open.delete(k);
  }
}

const safe = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** The page on which the network ends the sign-in. It needs no session, because the browser sends none after a visit elsewhere. */
export function returnRoute(app: Hono<any>, everywhere: () => SignIns[]): void {
  app.get("/connect/:network", async (c) => {
    c.header("cache-control", "no-store");
    try {
      const words = new URL(c.req.url).searchParams;
      // Every business has sign-ins of its own. The one-time word belongs to exactly one of them.
      const all = everywhere();
      const o = await (all.find((s) => s.knows(words.get("state"))) ?? all[0]!).returned(c.req.param("network"), words);
      if (o.stage === "failed") return c.html(page("It did not work", `<p>${safe(o.error!)}</p><p>You can close this tab and go back to ${APP_NAME}.</p>`), 400);
      return c.html(page("You are signed in", `<p>${o.stage === "done" ? "The channel is connected." : `One question is left. Go back to ${APP_NAME} to answer it.`} You can close this tab.</p>`));
    } catch (e) {
      if (!(e instanceof UserError)) throw e;
      return c.html(page("It did not work", `<p>${safe(e.message)}</p>`), 400);
    }
  });
}

export function signInRoutes(app: Hono<any>, signIns: SignIns, read: <T extends z.ZodType>(c: Context, schema: T) => Promise<z.infer<T>>): void {
  const fields = z.record(z.string().max(60), z.union([z.string().max(5_000), z.boolean()]));
  app.post("/api/signin", async (c) => {
    const input = await read(c, z.object({ network: z.string().max(60), fields }));
    return c.json(signIns.start(input.network, input.fields));
  });
  app.get("/api/signin/:ticket", (c) => c.json(signIns.look(c.req.param("ticket"))));
  app.post("/api/signin/:ticket/address", async (c) => c.json(await signIns.paste(c.req.param("ticket"), (await read(c, z.object({ address: z.string().max(10_000) }))).address)));
  app.post("/api/signin/:ticket/answers", async (c) => c.json(await signIns.answer(c.req.param("ticket"), (await read(c, z.object({ fields }))).fields)));
}
