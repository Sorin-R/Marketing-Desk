/**
 * The newsletter form that anybody can open. Somebody is in the contacts only after they pressed the button behind the link
 * in the email, so nobody can sign up others. No internet addresses are kept, and what is not confirmed is deleted.
 */
import type { Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import { ADDRESS, GROUP_LENGTH } from "../shared/contacts.ts";
import { type FormInput, type FormWords, FORM_WORDS, firstWords, LINK_DAYS, MOST_LETTERS, type SignUpView, WORD_LENGTH, type WrittenForm } from "../shared/signup.ts";
import { utcToLocal } from "../shared/time.ts";
import { describeBrain, getBrain } from "./brain.ts";
import { letterHtml, type MailError, mailProblem, mailTransport } from "./connectors/email.ts";
import { toHtml } from "./connectors/wordpress.ts";
import { contactFromForm } from "./contacts.ts";
import { audit, type Ctx, getSettings, UserError } from "./context.ts";
import { all, one, run, transaction } from "./db.ts";
import { unproven } from "./inbox.ts";
import type { Llm } from "./llm/service.ts";
import { stopped } from "./place.ts";
import { hasStopLink, mailAccount, newToken, ownAddress } from "./tools/mailer.ts";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const EVERY = 5_000;
const ROUND = 10;
const MAX_TRIES = 5;
/** The same address gets one email a day at most, and so many within the days that a link works. */
const PER_ADDRESS = 3;

interface Saved { on: boolean; key: string; form: FormInput | null; problem: string | null }
interface Row { id: number; address: string; name: string; words: string; token: string; state: "wait" | "sending" | "sent" | "unknown" | "failed" | "done"; at: number; sent_at: number | null; done_at: number | null; attempts: number }

const text = (most: number) => z.string().trim().min(1, "Please fill in every text.").max(most);
export const wordsSchema = z.object(Object.fromEntries(FORM_WORDS.map((w) => [w, text(WORD_LENGTH[w])])) as Record<keyof FormWords, z.ZodString>);
const formSchema = z.object({
  words: wordsSchema, lang: z.string().regex(/^[a-z]{2,3}(-[a-z0-9]{2,8})?$/i, "Enter the short name of the language, for example en or de."), color: z.string().regex(/^#[\da-f]{6}$/i),
  privacy: z.string().trim().max(500).refine((v) => !v || (/^https?:\/\//i.test(v) && URL.canParse(v)), "The address of the privacy page begins with https://"), askName: z.boolean(), group: z.string().trim().max(GROUP_LENGTH),
});

const written = z.object({
  lang: z.string().describe("The short code of the language, such as en, de or ro"),
  words: z.object(Object.fromEntries(FORM_WORDS.map((w) => [w, z.string().describe(`At most ${WORD_LENGTH[w]} characters`)])) as Record<keyof FormWords, z.ZodString>),
});

export class SignUps {
  #ctx: Ctx;
  #llm: Llm;
  #timer: NodeJS.Timeout | null = null;
  #running: Promise<void> | null = null;

  constructor(ctx: Ctx, llm: Llm) {
    this.#ctx = ctx;
    this.#llm = llm;
  }

  start(): void {
    // Nobody knows whether these arrived, so they are not sent again. If one did, its link works.
    run(this.#ctx.db, "UPDATE signups SET state = 'unknown', sent_at = COALESCE(sent_at, ?) WHERE state = 'sending'", this.#ctx.now());
    this.#timer = setInterval(() => void this.tick(), EVERY);
  }
  async stop(): Promise<void> {
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = null;
    await this.#running;
  }
  idle = (): Promise<unknown> => Promise.resolve(this.#running);

  #saved(): Saved {
    const row = one<{ value: string }>(this.#ctx.db, "SELECT value FROM settings WHERE key = 'signup'");
    return { on: false, key: "", form: null, problem: null, ...(row ? (JSON.parse(row.value) as Partial<Saved>) : {}) };
  }
  #save(change: Partial<Saved>): void {
    run(this.#ctx.db, "INSERT INTO settings VALUES ('signup', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", JSON.stringify({ ...this.#saved(), ...change }));
  }
  form(): FormInput {
    const brain = getBrain(this.#ctx), first = firstWords(brain.name), saved = this.#saved().form;
    if (saved) return { ...saved, words: { ...first, ...saved.words } };
    return { words: first, lang: "en", color: brain.colors[0]?.toLowerCase() ?? "#1f6feb", privacy: "", askName: true, group: "Newsletter" };
  }
  #account = () => mailAccount(this.#ctx, (JSON.parse(one<{ value: string }>(this.#ctx.db, "SELECT value FROM settings WHERE key = 'followups'")?.value ?? "{}") as { accountId?: number | null }).accountId);

  // What people outside see

  /** The form behind this address, if it takes people right now. */
  opens(key: string): boolean {
    const s = this.#saved();
    return s.on && s.key !== "" && s.key === key && hasStopLink(this.#ctx) && !this.#ctx.closed;
  }

  /** Somebody filled in the form. Whatever happens here, the page says the same, so that nobody can find out who is on the list. */
  ask(address: string, name: string): void {
    const { db, now } = this.#ctx, to = address.trim().toLowerCase();
    if (!ADDRESS.test(to)) throw new UserError(this.form().words.wrongText);
    const known = one<{ n: number; last: number | null }>(db, "SELECT COUNT(*) AS n, MAX(at) AS last FROM signups WHERE address = ? AND at > ?", to, now() - LINK_DAYS * DAY)!;
    if (known.n >= PER_ADDRESS || (known.last ?? 0) > now() - DAY) return;
    if (one<{ n: number }>(db, "SELECT COUNT(*) AS n FROM signups WHERE at > ?", now() - DAY)!.n >= MOST_LETTERS) {
      this.#save({ problem: `More than ${MOST_LETTERS} people filled in the form within a day. The app took no more of them, because a program may be behind it.` });
      return;
    }
    // A name is for a greeting. It is no place for advertising.
    const clean = name.replace(/[\p{C}<>]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 60);
    run(db, "INSERT INTO signups (address, name, words, token, state, at) VALUES (?, ?, ?, ?, 'wait', ?)", to, this.form().askName && !/:\/\/|www\.|@/i.test(clean) ? clean : "", this.form().words.consent, newToken(), now());
    void this.tick();
  }

  /** null: not one of ours. */
  state(token: string): "open" | "done" | "old" | null {
    const r = one<Row>(this.#ctx.db, "SELECT * FROM signups WHERE token = ?", token);
    if (!r) return null;
    return r.state === "done" ? "done" : this.#tooOld(r) ? "old" : "open";
  }
  #tooOld = (r: Pick<Row, "at" | "sent_at">) => (r.sent_at ?? r.at) < this.#ctx.now() - LINK_DAYS * DAY;

  /** The person pressed the button. From now on they are a contact who agreed. */
  confirm(token: string): void {
    const ctx = this.#ctx, { timezone } = getSettings(ctx);
    if (this.state(token) !== "open") return;
    transaction(ctx.db, () => {
      const r = one<Row>(ctx.db, "SELECT * FROM signups WHERE token = ?", token)!, day = (at: number) => utcToLocal(at, timezone).replace("T", " ");
      contactFromForm(ctx, { email: r.address, name: r.name, group: this.form().group, how: `Form on ${day(r.at)}, confirmed by email on ${day(ctx.now())}: “${r.words}”` });
      // They asked for it themselves, so an older wish for no emails no longer counts.
      run(ctx.db, "DELETE FROM optouts WHERE address = ?", r.address);
      run(ctx.db, "DELETE FROM signups WHERE address = ? AND id <> ?", r.address, r.id);
      run(ctx.db, "UPDATE signups SET state = 'done', done_at = ?, address = '', name = '', words = '' WHERE id = ?", ctx.now(), r.id);
    });
    audit(ctx, "reader", "signup.confirmed");
  }

  // Sending

  tick(): Promise<void> {
    this.#running ??= this.#work().catch((e: unknown) => console.error("Sign-up form:", e)).finally(() => (this.#running = null));
    return this.#running;
  }
  async #work(): Promise<void> {
    const ctx = this.#ctx, { db, now } = ctx;
    if (stopped(ctx)) return;
    run(db, "DELETE FROM signups WHERE (state NOT IN ('done', 'sending') AND COALESCE(sent_at, at) < ?) OR (state = 'done' AND done_at < ?)", now() - LINK_DAYS * DAY, now() - 90 * DAY);
    const rows = all<Row>(db, "SELECT * FROM signups WHERE state = 'wait' AND next_at <= ? ORDER BY id LIMIT ?", now(), ROUND);
    // Without the address of the server there is no link that works.
    if (!rows.length || !hasStopLink(ctx)) return;
    const account = this.#account();
    if (!account) return this.#save({ problem: "No mail account is connected. Add one in Channels." });
    const { words } = this.form(), mail = mailTransport(account.creds);
    try {
      for (const r of rows) {
        if (stopped(ctx)) return;
        if (!run(db, "UPDATE signups SET state = 'sending', attempts = attempts + 1 WHERE id = ? AND state = 'wait'", r.id).changes) continue;
        const end = (state: Row["state"], error: string | null = null) => run(db, "UPDATE signups SET state = ?, error = ?, sent_at = ? WHERE id = ? AND state = 'sending'", state, error, now(), r.id);
        const link = `${ctx.env.publicUrl}/join/yes/${r.token}`, foot = `${words.letterFoot}\n${account.creds.fromName}\n${account.creds.address ?? ""}`;
        try {
          await mail.sendMail({
            from: { name: account.creds.fromName!, address: ownAddress(account.creds) }, to: r.address, subject: words.subject,
            text: `${words.letter}\n\n${link}\n\n--\n${foot}`, html: letterHtml(`${toHtml(words.letter)}<p><a href="${link}">${link}</a></p>`, foot),
            // Holiday answers and the like stay away.
            headers: { "Auto-Submitted": "auto-generated" },
          });
          end("sent");
          if (this.#saved().problem) this.#save({ problem: null });
        } catch (e) {
          const p = mailProblem(e);
          if (p.kind === "unknown") end("unknown", p.message);
          else if (((e as MailError).command === "RCPT TO" && p.kind === "fatal") || r.attempts + 1 >= MAX_TRIES) end("failed", p.message);
          else {
            // The account has a problem, not this one address. Everybody waits.
            run(db, "UPDATE signups SET state = 'wait', error = ?, next_at = ? WHERE id = ?", p.message, now() + (p.kind === "retry" ? 5 : 30) * MINUTE, r.id);
            this.#save({ problem: p.message });
            return;
          }
        }
      }
    } finally {
      mail.close();
    }
  }

  // What the owner does

  change(form: FormInput): void {
    this.#save({ form });
  }
  switch(on: boolean): void {
    const ctx = this.#ctx;
    if (on && !hasStopLink(ctx)) throw new UserError("The form needs your server, because people open it over the internet.", 409);
    if (on && !this.#account()) throw new UserError("Connect the email account of your business first, on the page Channels.", 409);
    const s = this.#saved();
    this.#save({ on, key: s.key || newToken().replace(/[^a-z\d]/gi, "").slice(0, 12), problem: null, ...(on && { form: this.form() }) });
    audit(ctx, "user", on ? "signup.on" : "signup.off");
  }

  async write(language: string, signal?: AbortSignal): Promise<WrittenForm> {
    const brain = getBrain(this.#ctx), profile = describeBrain(brain);
    let cost: number | null = 0;
    const a = await this.#llm.json("writing", written, {
      system: [
        "You write all words of the newsletter form for the business described below, and of the email in which people confirm their address. The owner reads everything first.",
        [
          "Keep the meaning of every text in the example, and use the same fields. “text” may say in one or two sentences what people get from it, using only facts from the business profile. Promise no gift, no discount and no fixed number of emails.",
          "“consent” says clearly to what a person says yes: news and offers from this business by email, and that they can stop at any time. Name the business there.",
          "The confirmation email carries no advertising. “letter” ends directly before the link, which the app adds. Do not write a link or a placeholder.",
          `Keep the ${LINK_DAYS} days in “letterFoot”. Short, friendly and plain. No emojis.`,
        ].join("\n"),
        `<business_profile>\n${profile}\n</business_profile>`,
      ].join("\n\n"),
      turns: [{ role: "user", text: `Language: ${language}\n\nThe example, in English:\n${JSON.stringify(firstWords(brain.name), null, 1)}` }],
      signal, onCost: (d) => { cost = cost === null || d === null ? null : cost + d; },
    });
    const first = firstWords(brain.name);
    const words = Object.fromEntries(FORM_WORDS.map((w) => [w, a.words[w].trim().slice(0, WORD_LENGTH[w]) || first[w]])) as unknown as FormWords;
    return { words, lang: /^[a-z]{2,3}(-[a-z0-9]{2,8})?$/i.test(a.lang.trim()) ? a.lang.trim() : "en", verify: unproven(Object.values(words).join("\n"), `${profile}\n${JSON.stringify(first)}`), cost };
  }

  view(): SignUpView {
    const ctx = this.#ctx, s = this.#saved(), online = hasStopLink(ctx), form = this.form();
    const n = Object.fromEntries(all<{ state: string; n: number }>(ctx.db, "SELECT state, COUNT(*) AS n FROM signups GROUP BY state").map((r) => [r.state, r.n]));
    const link = online && s.key ? `${ctx.env.publicUrl}/join/${s.key}` : null;
    return {
      form, on: s.on, online, hasMail: this.#account() !== null, hasAi: this.#llm.list().length > 0, link,
      code: link && `<iframe src="${link}?in=page" title="${esc(form.words.heading)}" style="width:100%;max-width:480px;height:460px;border:0" loading="lazy"></iframe>`,
      confirmed: n.done ?? 0, waiting: (n.wait ?? 0) + (n.sending ?? 0) + (n.sent ?? 0) + (n.unknown ?? 0), failed: n.failed ?? 0, problem: s.problem, languages: getBrain(ctx).languages,
    };
  }
}

const esc = (s: string) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
const lines = (s: string) => esc(s).replaceAll("\n", "<br>");
/** White or black, whichever can be read on this colour. */
export function inkOn(color: string): string {
  const [r, g, b] = [1, 3, 5].map((i) => { const v = parseInt(color.slice(i, i + 2), 16) / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.179 ? "#000000" : "#ffffff";
}

/** `inside`: the page stands in a frame on the website of the business. */
export function joinPage(form: FormInput, title: string, body: string, inside = false): string {
  return `<!doctype html><html lang="${esc(form.lang)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="robots" content="noindex"><title>${esc(title)}</title><style>
*{box-sizing:border-box}body{margin:0;font:17px/1.5 system-ui,sans-serif;color:#1b1f24;background:${inside ? "#ffffff" : "#f3f5f7"}}
main{max-width:30rem;margin:${inside ? "0" : "min(12vh,6rem)"} auto;padding:${inside ? "4px" : "2rem"};background:#ffffff;${inside ? "" : "border-radius:14px;box-shadow:0 1px 3px #0002"}}
h1{font-size:1.5rem;line-height:1.25;margin:0 0 .6rem;overflow-wrap:anywhere}p{margin:0 0 1rem}label{display:block;font-weight:600;margin:0 0 .9rem}
input{display:block;width:100%;margin-top:.25rem;padding:.6rem .7rem;font:inherit;font-weight:400;color:inherit;background:#ffffff;border:1px solid #767d86;border-radius:8px}
button{font:inherit;font-weight:600;padding:.65rem 1.3rem;border:0;border-radius:8px;background:${form.color};color:${inkOn(form.color)};cursor:pointer}
:is(input,button,a):focus-visible{outline:3px solid ${form.color};outline-offset:2px}.small{font-size:.88rem;color:#4b535d}.small a{color:inherit}.bad{color:#b3261e;font-weight:600}
.trap{position:absolute;left:-9999px}@media(max-width:560px){main{margin:0 auto;border-radius:0;box-shadow:none}body{background:#ffffff}}
</style></head><body><main><h1>${esc(title)}</h1>${body}</main></body></html>`;
}

export function formPage(form: FormInput, o: { inside?: boolean; wrong?: boolean; address?: string; name?: string; preview?: boolean } = {}): string {
  const w = form.words;
  return joinPage(form, w.heading, `<p>${lines(w.text)}</p><form method="post">
${o.wrong ? `<p class="bad" role="alert">${esc(w.wrongText)}</p>` : ""}
<label>${esc(w.emailLabel)}<input type="email" name="email" autocomplete="email" required maxlength="254" value="${esc(o.address ?? "")}"></label>
${form.askName ? `<label>${esc(w.nameLabel)}<input name="name" autocomplete="given-name" maxlength="60" value="${esc(o.name ?? "")}"></label>` : ""}
<label class="trap" aria-hidden="true">Website<input name="website" tabindex="-1" autocomplete="off"></label>
<p class="small">${lines(w.consent)}${form.privacy ? ` <a href="${esc(form.privacy)}" target="_blank" rel="noopener">${esc(w.privacyLabel)}</a>` : ""}</p>
<button${o.preview ? " disabled" : ""}>${esc(w.button)}</button></form>`, o.inside);
}

/**
 * The form may stand on another website. Only the form: the page behind the link in the email may not. It must be asked before
 * the rules for all other pages, because whoever is asked first has the last word.
 */
export const joinHeaders = async (c: Context, next: () => Promise<void>): Promise<void> => {
  await next();
  // Browsers then say where a form comes from, which also old ones do.
  c.res.headers.set("referrer-policy", "same-origin");
  c.res.headers.set("cache-control", "no-store");
  if (c.req.path.startsWith("/join/yes/")) return;
  c.res.headers.delete("x-frame-options");
  c.res.headers.set("content-security-policy", "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors *");
};

/** The pages that anybody can open. */
export function joinRoutes(app: Hono<any>, o: { all: () => SignUps[]; resting: () => boolean; source: (c: Context) => string; now: () => number }): void {
  /** When somebody filled in a form from which connection. Only in memory, and only for an hour. */
  const seen = new Map<string, number[]>();
  const tooMany = (who: string): boolean => {
    const hour = o.now() - 60 * MINUTE;
    for (const [k, times] of seen) if (times.at(-1)! < hour) seen.delete(k);
    const times = (seen.get(who) ?? []).filter((t) => t > hour);
    if (times.length >= 10) return true;
    seen.set(who, [...times, o.now()]);
    return false;
  };
  const plain = { ...{ lang: "en", color: "#1f6feb", privacy: "", askName: false, group: "" }, words: firstWords("") };
  const gone = (c: Context) => c.html(joinPage(plain, "This page is not there", "<p>The form is closed, or the address is wrong.</p>"), 404);
  const later = (c: Context) => c.html(joinPage(plain, "Please come back later", "<p>This page takes a short break.</p>"), 503);
  const small = bodyLimit({ maxSize: 10_000, onError: gone });
  const inside = (c: Context) => c.req.query("in") === "page";

  const byToken = (token: string) => { for (const s of o.all()) { const state = s.state(token); if (state) return { s, state }; } return null; };
  const answer = (c: Context, found: ReturnType<typeof byToken>) => {
    if (!found) return gone(c);
    const form = found.s.form(), w = form.words;
    if (found.state === "done") return c.html(joinPage(form, w.doneHeading, `<p>${lines(w.doneText)}</p>`));
    if (found.state === "old") return c.html(joinPage(form, w.heading, `<p>${lines(w.oldText)}</p>`), 410);
    // Some mail programs open every link by themselves, so opening it is not a yes yet.
    return c.html(joinPage(form, w.confirmHeading, `<form method="post"><p>${lines(w.consent)}</p><button>${esc(w.confirmButton)}</button></form>`));
  };
  app.get("/join/yes/:token", (c) => (o.resting() ? later(c) : answer(c, byToken(c.req.param("token")))));
  app.post("/join/yes/:token", small, (c) => {
    if (o.resting()) return later(c);
    const token = c.req.param("token")!;
    byToken(token)?.s.confirm(token);
    return answer(c, byToken(token));
  });

  app.get("/join/:key", (c) => {
    if (o.resting()) return later(c);
    const s = o.all().find((x) => x.opens(c.req.param("key")));
    return s ? c.html(formPage(s.form(), { inside: inside(c) })) : gone(c);
  });
  app.post("/join/:key", small, async (c) => {
    if (o.resting()) return later(c);
    const s = o.all().find((x) => x.opens(c.req.param("key")!));
    if (!s) return gone(c);
    const body = await c.req.parseBody().catch(() => ({}) as Record<string, unknown>), field = (k: string) => (typeof body[k] === "string" ? body[k] : "");
    const address = field("email").slice(0, 300), name = field("name").slice(0, 200), form = s.form(), w = form.words;
    if (!ADDRESS.test(address.trim().toLowerCase())) return c.html(formPage(form, { inside: inside(c), wrong: true, address, name }), 400);
    // Nobody sees the field “website”. Only programs fill it in.
    if (!field("website") && !tooMany(o.source(c))) s.ask(address, name);
    return c.html(joinPage(form, w.thanksHeading, `<p role="status">${lines(w.thanksText)}</p>`, inside(c)));
  });
}

/** Everything here needs a signed-in person. */
export function signUpRoutes(app: Hono<any>, s: SignUps, read: <T extends z.ZodType>(c: Context, schema: T) => Promise<z.infer<T>>): void {
  const view = (c: Context) => c.json(s.view());
  app.get("/api/signup", view);
  app.put("/api/signup", async (c) => { s.change(await read(c, formSchema)); return view(c); });
  app.put("/api/signup/on", async (c) => { s.switch((await read(c, z.object({ on: z.boolean() }))).on); return view(c); });
  app.post("/api/signup/write", async (c) => c.json(await s.write((await read(c, z.object({ language: z.string().trim().min(2, "Enter a language.").max(60) }))).language, c.req.raw.signal)));
  app.get("/api/signup/preview", (c) => c.html(formPage(s.form(), { preview: true })));
}
