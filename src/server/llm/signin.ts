import { randomBytes, randomUUID } from "node:crypto";
import type { Context, Hono } from "hono";
import { z } from "zod";
import { APP_NAME } from "../../shared/app.ts";
import type { AiSignInView } from "../../shared/types.ts";
import { challenge } from "../connectors/oauth.ts";
import { type Hub, UserError } from "../context.ts";
import { page } from "../tools/routes.ts";
import { accounts, type Attempt, finishSignIn, signInPage } from "./chatgpt-account.ts";

const WHERE = ["chatgpt", "openrouter"] as const;
type Where = (typeof WHERE)[number];
const NAME: Record<Where, string> = { chatgpt: "ChatGPT", openrouter: "OpenRouter" };

interface Open extends Attempt {
  at: number;
  where: Where;
  stage: "waiting" | "working" | "done" | "failed";
  /** The key from OpenRouter. It never goes to the browser. */
  key?: string;
  first?: boolean;
  error?: string;
}
const KEEP = 30 * 60_000;
const random = (n: number) => randomBytes(n).toString("base64url");

/**
 * Signs in to an AI on its own page, so that nobody has to look for an API key. All businesses share the AI models,
 * so this exists once for the whole app. What waits in between is kept only in memory.
 */
export class AiSignIns {
  #hub: Hub;
  #open = new Map<string, Open>();

  constructor(hub: Hub) {
    this.#hub = hub;
  }

  /** elsewhere: the browser runs on another device, so no page can send it back to this one. */
  start(where: Where, o: { account?: number; elsewhere?: boolean }): { ticket: string; address: string; paste: AiSignInView["paste"] } {
    const { env } = this.#hub;
    const online = env.mode === "server" && env.publicUrl?.startsWith("https://") ? env.publicUrl : null;
    // ChatGPT sends people back only to 127.0.0.1, whatever computer that is for them.
    const back = where === "chatgpt" ? `http://127.0.0.1:${env.port}/connect/chatgpt` : online ? `${online}/connect/openrouter` : env.mode === "computer" && !o.elsewhere ? `http://localhost:${env.port}/connect/openrouter` : "";
    const open: Open = { at: this.#hub.now(), where, state: random(24), nonce: random(24), verifier: random(48), back, account: where === "chatgpt" ? o.account : undefined, stage: "waiting" };
    this.#forget();
    const address = where === "chatgpt" ? signInPage(this.#hub, open)
      : `https://openrouter.ai/auth?${new URLSearchParams({ ...(back && { callback_url: back, state: open.state }), code_challenge: challenge(open.verifier), code_challenge_method: "S256", key_label: APP_NAME })}`;
    const ticket = randomUUID();
    this.#open.set(ticket, open);
    return { ticket, address, paste: !back ? "code" : where === "chatgpt" && (o.elsewhere || env.mode === "server") ? "address" : null };
  }

  look(ticket: string): AiSignInView {
    const { stage, error, account, first, key, back } = this.#find(ticket);
    return { stage: stage === "working" ? "waiting" : stage, error, first, paste: back ? null : "code", hint: key?.slice(-4), account: account === undefined ? undefined : accounts(this.#hub).find((a) => a.id === account) };
  }

  /** The key of a finished sign-in, for the request that saves the model or asks for the list of models. */
  key(ticket: string): string {
    const o = this.#find(ticket);
    if (o.stage !== "done" || !o.key) throw new UserError("This sign-in is not ready. Start it again.", 409);
    return o.key;
  }
  forget = (ticket: string): boolean => this.#open.delete(ticket);

  /** Opened by the browser without a session, so only the one-time word in the address counts. */
  async returned(where: Where, words: URLSearchParams): Promise<Open> {
    this.#forget();
    const state = words.get("state");
    const o = state && [...this.#open.values()].find((x) => x.where === where && x.state === state);
    if (!o) throw new UserError(`This sign-in is over, or it was started somewhere else. Go back to ${APP_NAME} and start it again.`);
    return this.#take(o, words);
  }

  async #take(o: Open, words: URLSearchParams): Promise<Open> {
    // The page was loaded a second time.
    if (o.stage !== "waiting") return o;
    const code = words.get("code"), no = words.get("error");
    if (!code) return Object.assign(o, { stage: "failed", error: /denied|cancel/i.test(no ?? "") ? `You did not allow it on the page of ${NAME[o.where]}. Start again when you want to.` : `${NAME[o.where]} did not finish the sign-in.${no ? ` It said: ${no.slice(0, 200)}` : ""}` });
    // From here on the code is used up, whatever happens.
    o.stage = "working";
    try {
      if (o.where === "openrouter") o.key = await this.#swap(o, code);
      else {
        const { account, first, problem } = await finishSignIn(this.#hub, o, words);
        Object.assign(o, { account, first });
        if (problem) throw new UserError(problem);
      }
      o.stage = "done";
    } catch (e) {
      if (!(e instanceof UserError)) console.error(`Signing in to ${NAME[o.where]} failed unexpectedly:`, e);
      Object.assign(o, { stage: "failed", error: e instanceof UserError ? e.message : "Something went wrong inside the app. The details are in its log." });
    }
    return o;
  }

  /** OpenRouter gives a normal API key for the code. It belongs to the user's account there. */
  async #swap(o: Open, code: string): Promise<string> {
    let r: Response, body: { key?: unknown } | null;
    try {
      r = await this.#hub.fetch("https://openrouter.ai/api/v1/auth/keys", { method: "POST", redirect: "error", signal: AbortSignal.timeout(30_000), headers: { "content-type": "application/json" }, body: JSON.stringify({ code, code_verifier: o.verifier, code_challenge_method: "S256" }) });
      body = (await r.json().catch(() => null)) as typeof body;
    } catch (e) {
      console.error("Signing in to OpenRouter:", e);
      throw new UserError("OpenRouter could not be reached. Check your internet connection and start again.");
    }
    if (!r.ok || typeof body?.key !== "string" || !body.key) throw new UserError(r.status >= 500 ? "OpenRouter has a problem on its side. Try again later." : "OpenRouter did not accept this code. It works once, and only for 10 minutes. Start again.");
    return body.key;
  }

  /** The browser could not open the last page, or that page only showed a code. */
  async paste(ticket: string, text: string): Promise<AiSignInView> {
    const o = this.#find(ticket), typed = text.trim();
    const words = URL.canParse(typed) ? new URL(typed).searchParams : null;
    if (words) {
      if (!words.has("code") && !words.has("error")) throw new UserError("This is not the address of the last page. Copy everything that the address line of your browser shows after you said yes.");
      if (o.back && words.get("state") !== o.state) throw new UserError("This address belongs to another sign-in. Open the sign-in page once more from here.");
      await this.#take(o, words);
    } else {
      if (o.where !== "openrouter" || !/^[\w.~-]{6,500}$/.test(typed)) throw new UserError(o.back ? "This is not the address of the last page. Copy everything that the address line of your browser shows after you said yes." : "This is not the code that the page shows. Copy it once more.");
      await this.#take(o, new URLSearchParams({ code: typed }));
    }
    return this.look(ticket);
  }

  #find(ticket: string): Open {
    this.#forget();
    const o = this.#open.get(ticket);
    if (!o) throw new UserError("This sign-in took longer than 30 minutes. Start it again.", 409);
    return o;
  }
  #forget(): void {
    for (const [k, o] of this.#open) if (this.#hub.now() - o.at > KEEP) this.#open.delete(k);
  }
}

const safe = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** The pages on which the sign-ins end. They need no session, because the browser sends none after a visit elsewhere. */
export function aiReturnRoutes(app: Hono<any>, signIns: AiSignIns): void {
  for (const where of WHERE) {
    app.get(`/connect/${where}`, async (c) => {
      c.header("cache-control", "no-store");
      try {
        const o = await signIns.returned(where, new URL(c.req.url).searchParams);
        if (o.stage === "failed") return c.html(page("It did not work", `<p>${safe(o.error!)}</p><p>You can close this tab and go back to ${APP_NAME}.</p>`), 400);
        return c.html(page("You are signed in", `<p>Go back to ${APP_NAME} and choose a model. You can close this tab.</p>`));
      } catch (e) {
        if (!(e instanceof UserError)) throw e;
        return c.html(page("It did not work", `<p>${safe(e.message)}</p>`), 400);
      }
    });
  }
}

export function aiSignInRoutes(app: Hono<any>, signIns: AiSignIns, read: <T extends z.ZodType>(c: Context, schema: T) => Promise<z.infer<T>>): void {
  app.post("/api/llm/signin", async (c) => {
    const { where, ...o } = await read(c, z.object({ where: z.enum(WHERE), account: z.number().int().optional(), elsewhere: z.boolean().optional() }));
    return c.json(signIns.start(where, o));
  });
  app.get("/api/llm/signin/:ticket", (c) => c.json(signIns.look(c.req.param("ticket"))));
  app.post("/api/llm/signin/:ticket/paste", async (c) => c.json(await signIns.paste(c.req.param("ticket"), (await read(c, z.object({ text: z.string().max(10_000) }))).text)));
}
