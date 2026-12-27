import { createHash } from "node:crypto";
import type { Context, Hono } from "hono";
import { z } from "zod";
import { AT_ONCE, type DuePerson, fillName, type FollowUp, type FollowUpPage, GROUP_LENGTH, LETTER_KIND_KEYS, LETTER_LENGTH, type LetterInput, type LetterKind, SUBJECT_LENGTH, type WrittenLetter } from "../shared/contacts.ts";
import { utcToLocal } from "../shared/time.ts";
import { describeBrain, getBrain } from "./brain.ts";
import { type ContactRow, forgetLetters, listGroups, todayOf } from "./contacts.ts";
import { audit, type Ctx, getSettings, UserError } from "./context.ts";
import { stopped } from "./place.ts";
import { all, one, run, transaction } from "./db.ts";
import { unproven } from "./inbox.ts";
import type { Llm } from "./llm/service.ts";
import { markedLetter } from "./marks.ts";
import { DAILY, hasStopLink, mailAccount, newToken, ownAddress, sendLetters, sendTest } from "./tools/mailer.ts";
import { WRITING_RULES } from "./write.ts";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const EVERY = 5_000;
/** So many letters in one round, which is about four a second at most. */
const ROUND = 20;
/** Who joined a few days before the welcome email was written still gets it. */
const BEFORE = 7 * DAY;
/** A welcome that comes a month late is none, for example after the app was off for long. */
const TOO_LATE = 30 * DAY;
/** Letters that the app sends by itself go out in these hours of the business. */
const HOURS = [8, 20] as const;

interface Row { id: number; kind: LetterKind; subject: string; text: string; group_name: string | null; days: number; on_at: number | null; auto: number; sent_at: number | null; created_at: number; updated_at: number }
interface LetterRow { id: number; contact_id: number | null; address: string; name: string; subject: string; text: string; token: string; attempts: number }
interface Saved { accountId: number | null; daily: number; problem: string | null }
const START: Saved = { accountId: null, daily: DAILY, problem: null };

/** Only people who said yes, and who did not ask for a stop. Everything that sends goes through this. */
const ALLOWED = "c.email IS NOT NULL AND c.agreed_at IS NOT NULL AND NOT EXISTS (SELECT 1 FROM optouts o WHERE o.address = c.email)";
const IN_GROUP = "(?1 IS NULL OR EXISTS (SELECT 1 FROM contact_groups g WHERE g.contact_id = c.id AND g.name = ?1))";

const nameOf = (c: Pick<ContactRow, "name" | "greeting">) => c.greeting || c.name;

const written = z.object({
  subject: z.string().min(1).describe("At most 60 characters. Says what is inside, without shouting"),
  text: z.string().min(1).describe("The letter, beginning with a greeting that contains {{name}}"),
});
const LETTER_RULES = [
  "Begin with a greeting that contains {{name}} exactly like this, for example “Hello {{name}},”. The app puts the name in, and leaves it out when it does not know it. Use {{name}} nowhere else.",
  "At most 120 words in short paragraphs, with one next step. End with the name of the business. Use a web address or a phone number only if it stands in the business profile or in the wish of the owner.",
  "These people agreed to get emails. Do not explain why they get this one, and do not write how to stop: the app adds both, and the postal address.",
  "The same letter goes to many people. Do not pretend to know what somebody bought, said or likes.",
].join("\n");
const TASK: Record<LetterKind, (days: number) => string> = {
  welcome: (days) => `A welcome email for somebody who joined the list of customers ${days ? `${days} ${days === 1 ? "day" : "days"} ago` : "today"}. Say thank you, say in one sentence what the business is good at, and name one easy first step.`,
  winback: (days) => `A “we miss you” email for customers who have not bought anything for about ${days} days. Warm and light, without reproach or pressure. Give one real reason to come back. No discount, unless the owner asks for one.`,
  once: () => "One email with news or an offer for customers.",
};

/** Letters to contacts. They wait for the owner's yes, unless the owner allowed a certain letter to go out by itself. */
export class FollowUps {
  #ctx: Ctx;
  #llm: Llm;
  #timer: NodeJS.Timeout | null = null;
  #running: Promise<void> | null = null;
  #looked = 0;

  constructor(ctx: Ctx, llm: Llm) {
    this.#ctx = ctx;
    this.#llm = llm;
  }

  start(): void {
    // Nobody knows whether these arrived, so they are not sent again.
    run(this.#ctx.db, "UPDATE letters SET status = 'unknown', text = '', error = 'The app stopped while sending.' WHERE status = 'sending'");
    this.#timer = setInterval(() => void this.tick(), EVERY);
  }

  async stop(): Promise<void> {
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = null;
    await this.#running;
  }

  idle = (): Promise<unknown> => Promise.resolve(this.#running);

  tick(): Promise<void> {
    this.#running ??= this.#work().catch((e: unknown) => console.error("Follow-up emails:", e)).finally(() => (this.#running = null));
    return this.#running;
  }

  #saved(): Saved {
    const row = one<{ value: string }>(this.#ctx.db, "SELECT value FROM settings WHERE key = 'followups'");
    return { ...START, ...(row ? (JSON.parse(row.value) as Partial<Saved>) : {}) };
  }
  #save(change: Partial<Saved>): void {
    run(this.#ctx.db, "INSERT INTO settings VALUES ('followups', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", JSON.stringify({ ...this.#saved(), ...change }));
  }

  async #work(): Promise<void> {
    const ctx = this.#ctx;
    if (stopped(ctx)) return;
    const now = ctx.now();
    if (now - this.#looked >= MINUTE || now < this.#looked) {
      this.#looked = now;
      this.#byItself();
    }
    if (!one(ctx.db, "SELECT 1 FROM letters WHERE status = 'waiting' AND (next_try_at IS NULL OR next_try_at <= ?) LIMIT 1", now)) return;
    const { accountId, daily, problem } = this.#saved();
    const room = Math.min(daily - this.#sentToday(), ROUND);
    if (room <= 0) return;
    const account = mailAccount(ctx, accountId);
    if (!account) return this.#save({ problem: "No mail account is connected. Add one in Channels." });
    let known = problem;
    await sendLetters(ctx, {
      table: "letters", creds: account.creds, goOn: () => !stopped(ctx),
      letters: all<LetterRow>(ctx.db, "SELECT * FROM letters WHERE status = 'waiting' AND (next_try_at IS NULL OR next_try_at <= ?) ORDER BY id LIMIT ?", now, room),
      // The yes may have been taken back, or the address may be another one, since the owner pressed Send.
      allowed: (l) => !!one(ctx.db, `SELECT 1 FROM contacts c WHERE c.id = ? AND c.email = ? AND ${ALLOWED}`, l.contact_id, l.address),
      problem: (text) => { if (text !== known) this.#save({ problem: (known = text) }); },
    });
    // Somebody was deleted while their letter was on its way.
    forgetLetters(ctx);
  }

  #sentToday = (): number => one<{ n: number }>(this.#ctx.db, "SELECT COUNT(*) AS n FROM letters WHERE status IN ('sent', 'unknown') AND sent_at > ?", this.#ctx.now() - DAY)!.n;

  /** Letters that the owner allowed to go out without asking. Many at once are unusual, for example after a file was read, so then the app asks all the same. */
  #byItself(): void {
    const ctx = this.#ctx;
    const hour = Number(utcToLocal(ctx.now(), getSettings(ctx).timezone).slice(11, 13));
    if (hour < HOURS[0] || hour >= HOURS[1]) return;
    for (const f of all<Row>(ctx.db, "SELECT * FROM followups WHERE auto = 1 AND on_at IS NOT NULL")) {
      const due = this.#due(f);
      if (due.length && due.length <= AT_ONCE && mailAccount(ctx, this.#saved().accountId)) this.#queue(f, due, "publisher");
    }
  }

  /** Who should get it now, and did not get it yet. */
  #due(f: Row): ContactRow[] {
    const { db } = this.#ctx;
    if (f.kind !== "once" && f.on_at === null) return [];
    const now = this.#ctx.now();
    const not = (about: string) => `NOT EXISTS (SELECT 1 FROM letters l WHERE l.followup_id = ?2 AND l.contact_id = c.id AND l.about = ${about} AND l.status <> 'cancelled' AND NOT (l.status = 'failed' AND l.address <> c.email))`;
    const base = `SELECT c.* FROM contacts c WHERE ${ALLOWED} AND ${IN_GROUP}`;
    if (f.kind === "once") {
      // After it was sent, only those are left whom the owner stopped before their turn, or whose wrong address was corrected. Who joins the group later is not meant.
      const left = f.sent_at === null ? "" : "AND EXISTS (SELECT 1 FROM letters x WHERE x.followup_id = ?2 AND x.contact_id = c.id AND x.status IN ('cancelled', 'failed'))";
      return all(db, `${base} AND ${not("''")} ${left} ORDER BY c.id`, f.group_name, f.id);
    }
    if (f.kind === "welcome") {
      return all(db, `${base} AND ${not("''")} AND c.joined_at >= ?3 AND c.joined_at <= ?4 ORDER BY c.joined_at, c.id`, f.group_name, f.id, Math.max(f.on_at! - BEFORE, now - f.days * DAY - TOO_LATE), now - f.days * DAY);
    }
    const last = new Date(Date.parse(`${todayOf(this.#ctx)}T00:00Z`) - f.days * DAY).toISOString().slice(0, 10);
    return all(db, `${base} AND ${not("c.last_order")} AND c.last_order <= ?3 ORDER BY c.last_order DESC, c.id`, f.group_name, f.id, last);
  }

  #check(f: Row, due: ContactRow[]): string {
    return createHash("sha256").update(JSON.stringify([f.id, f.updated_at, f.subject, markedLetter(this.#ctx, f.id, f.text), due.map((c) => [c.id, c.email, nameOf(c), c.last_order])])).digest("base64url").slice(0, 24);
  }

  #queue(f: Row, people: ContactRow[], actor: string, status: "waiting" | "skipped" = "waiting"): void {
    const ctx = this.#ctx;
    const now = ctx.now();
    const text = markedLetter(ctx, f.id, f.text);
    transaction(ctx.db, () => {
      for (const c of people) {
        const name = nameOf(c);
        run(
          ctx.db, `INSERT INTO letters (followup_id, contact_id, about, address, name, subject, text, token, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(followup_id, contact_id, about) DO UPDATE SET address = excluded.address, name = excluded.name, subject = excluded.subject, text = excluded.text, status = excluded.status, created_at = excluded.created_at, attempts = 0, next_try_at = NULL, error = NULL, sent_at = NULL
           WHERE letters.status = 'cancelled' OR (letters.status = 'failed' AND letters.address <> excluded.address)`,
          f.id, c.id, f.kind === "winback" ? c.last_order! : "", c.email!, c.name, fillName(f.subject, name), status === "waiting" ? fillName(text, name) : "", newToken(), status, now,
        );
      }
      if (f.kind === "once" && status === "waiting") run(ctx.db, "UPDATE followups SET sent_at = ? WHERE id = ?", now, f.id);
    });
    if (status === "waiting") audit(ctx, actor, "followup.sent", { name: f.subject, count: people.length });
  }

  #row(id: number): Row {
    const f = one<Row>(this.#ctx.db, "SELECT * FROM followups WHERE id = ?", id);
    if (!f) throw new UserError("This email is no longer there. Load the page again.", 404);
    return f;
  }

  #account() {
    const account = mailAccount(this.#ctx, this.#saved().accountId);
    if (!account) throw new UserError("Connect a mail account first, on the page Channels.", 409);
    return account;
  }

  /** The owner saw the people and the text behind `check`, and says yes to exactly these. */
  #agreed(id: number, check: string): { f: Row; due: ContactRow[] } {
    const f = this.#row(id);
    const due = this.#due(f);
    if (this.#check(f, due) !== check) throw new UserError("Something changed while you were looking at it. Please look at the list again.", 409);
    return { f, due };
  }

  send(id: number, check: string): number {
    const { f, due } = this.#agreed(id, check);
    if (!due.length) throw new UserError("Nobody is due right now.", 409);
    if (getSettings(this.#ctx).paused) throw new UserError("Publishing is stopped, and emails belong to it. Press Start again at the top of the page first.", 409);
    this.#account();
    this.#queue(f, due, "user");
    void this.tick();
    return due.length;
  }

  /** One person who should not get this letter. */
  skip(id: number, contact: number): void {
    const f = this.#row(id);
    const person = this.#due(f).find((c) => c.id === contact);
    if (person) this.#queue(f, [person], "user", "skipped");
  }

  setAuto(id: number, auto: boolean, check: string): void {
    if (!auto) return void run(this.#ctx.db, "UPDATE followups SET auto = 0 WHERE id = ?", this.#row(id).id);
    const { f } = this.#agreed(id, check);
    if (f.kind === "once" || f.on_at === null) throw new UserError("Only an email that is switched on can go out by itself.", 409);
    this.#account();
    run(this.#ctx.db, "UPDATE followups SET auto = 1 WHERE id = ?", id);
    audit(this.#ctx, "user", "followup.auto_on", { name: f.subject });
    this.#looked = 0;
  }

  setOn(id: number, on: boolean): void {
    const f = this.#row(id);
    if (f.kind === "once" || on === (f.on_at !== null)) return;
    run(this.#ctx.db, "UPDATE followups SET on_at = ?, auto = 0 WHERE id = ?", on ? this.#ctx.now() : null, id);
    if (!on) this.halt(id);
  }

  /** Letters that did not leave yet stay here. */
  halt(id: number): number {
    return run(this.#ctx.db, "UPDATE letters SET status = 'cancelled', text = '' WHERE followup_id = ? AND status = 'waiting'", id).changes;
  }

  #clean(i: LetterInput): LetterInput {
    const c = { ...i, subject: i.subject.replace(/\s+/g, " ").trim(), text: i.text.trim(), group: i.group?.trim() || null, days: i.kind === "once" ? 0 : i.days };
    if (!c.subject) throw new UserError("Enter a subject.");
    if (!c.text) throw new UserError("Write the email first.");
    if (/\{\{(?!name\}\})/.test(c.subject + c.text)) throw new UserError("Only {{name}} can be filled in. Please check the words between {{ and }}.");
    if (c.kind === "winback" && c.days < 7) throw new UserError("Wait at least 7 days after the last purchase.");
    return c;
  }

  create(input: LetterInput): number {
    const c = this.#clean(input);
    const now = this.#ctx.now();
    return run(this.#ctx.db, "INSERT INTO followups (kind, subject, text, group_name, days, on_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)", c.kind, c.subject, c.text, c.group, c.days, c.kind === "once" ? null : now, now, now).id;
  }

  update(id: number, input: LetterInput): void {
    const f = this.#row(id);
    if (f.sent_at !== null) throw new UserError("This email was sent already. Write a new one.", 409);
    const c = this.#clean({ ...input, kind: f.kind });
    const same = c.subject === f.subject && c.text === f.text && c.group === f.group_name && c.days === f.days;
    // The yes to sending without asking was for the old text and the old people.
    if (!same) run(this.#ctx.db, "UPDATE followups SET subject = ?, text = ?, group_name = ?, days = ?, auto = 0, updated_at = ? WHERE id = ?", c.subject, c.text, c.group, c.days, Math.max(this.#ctx.now(), f.updated_at + 1), id);
  }

  remove(id: number): void {
    this.#row(id);
    this.halt(id);
    run(this.#ctx.db, "DELETE FROM followups WHERE id = ?", id);
  }

  /** To the owner, as the first person would get it. */
  async test(id: number): Promise<string> {
    const f = this.#row(id);
    const { creds } = this.#account();
    const { subject, text } = this.#example({ ...f, text: markedLetter(this.#ctx, f.id, f.text) }, this.#due(f)[0]);
    const to = ownAddress(creds);
    await sendTest(this.#ctx, creds, { to, name: "", subject, text });
    return to;
  }

  saveSettings(change: { accountId?: number | null; daily?: number }): void {
    this.#save({ ...change, problem: null });
    run(this.#ctx.db, "UPDATE letters SET next_try_at = NULL WHERE status = 'waiting'");
  }

  /** No name and no address of a customer goes to the AI. */
  async write(i: { kind: LetterKind; days: number; wish: string; current?: { subject: string; text: string } }, signal?: AbortSignal): Promise<WrittenLetter> {
    const profile = describeBrain(getBrain(this.#ctx));
    let cost: number | null = 0;
    const request = [TASK[i.kind](i.days), i.wish && `The owner wishes: ${i.wish}`, i.current?.text && `Change this letter accordingly, and keep what is good:\nSubject: ${i.current.subject}\n${i.current.text}`].filter(Boolean).join("\n\n");
    const l = await this.#llm.json("writing", written, {
      system: ["You write emails from the business described below to its customers. The owner checks every email before it goes out.", WRITING_RULES, LETTER_RULES, `<business_profile>\n${profile}\n</business_profile>`].join("\n\n"),
      turns: [{ role: "user", text: request }], signal, onCost: (d) => { cost = cost === null || d === null ? null : cost + d; },
    });
    const subject = l.subject.replace(/\s+/g, " ").trim().slice(0, SUBJECT_LENGTH);
    return { subject, text: l.text.trim(), verify: unproven(`${subject}\n${l.text}`, `${profile}\n${request}`), cost };
  }

  #example(f: Row, c: ContactRow | undefined): { subject: string; text: string } {
    const name = c ? nameOf(c) : "Ana";
    return { subject: fillName(f.subject, name), text: fillName(f.text, name) };
  }

  #view(f: Row): FollowUp {
    const { db } = this.#ctx;
    const { timezone } = getSettings(this.#ctx);
    const due = this.#due(f);
    const n = Object.fromEntries(all<{ status: string; n: number }>(db, "SELECT status, COUNT(*) AS n FROM letters WHERE followup_id = ? GROUP BY status", f.id).map((r) => [r.status, r.n]));
    return {
      id: f.id, kind: f.kind, subject: f.subject, text: f.text, group: f.group_name, days: f.days, on: f.on_at !== null, auto: !!f.auto, sentLocal: f.sent_at === null ? null : utcToLocal(f.sent_at, timezone),
      due: due.slice(0, 100).map((c): DuePerson => ({ id: c.id, name: c.name, email: c.email!, day: f.kind === "winback" ? c.last_order : f.kind === "welcome" ? utcToLocal(c.joined_at!, timezone).slice(0, 10) : null })),
      dueTotal: due.length, check: this.#check(f, due), example: this.#example(f, due[0]), marked: markedLetter(this.#ctx, f.id, f.text) !== f.text,
      reach: one<{ n: number }>(db, `SELECT COUNT(*) AS n FROM contacts c WHERE ${ALLOWED} AND ${IN_GROUP}`, f.group_name)!.n,
      counts: { sent: n.sent ?? 0, waiting: (n.waiting ?? 0) + (n.sending ?? 0), failed: (n.failed ?? 0) + (n.unknown ?? 0), stopped: n.optedout ?? 0 },
      failed: all(db, "SELECT name, address, COALESCE(error, '') AS error FROM letters WHERE followup_id = ? AND status IN ('failed', 'unknown') ORDER BY id DESC LIMIT 20", f.id),
    };
  }

  view(): FollowUpPage {
    const ctx = this.#ctx;
    const { accountId, daily, problem } = this.#saved();
    const accounts = all<{ id: number; label: string }>(ctx.db, "SELECT id, label FROM accounts WHERE network = 'email' ORDER BY id").map((a) => ({ ...a, address: ownAddress(mailAccount(ctx, a.id)!.creds) }));
    return {
      followups: all<Row>(ctx.db, "SELECT * FROM followups ORDER BY sent_at IS NOT NULL, created_at DESC, id DESC").map((f) => this.#view(f)),
      accounts, accountId: mailAccount(ctx, accountId)?.id ?? null, daily, sentToday: this.#sentToday(), problem: accounts.length ? problem : null, hasAi: this.#llm.list().length > 0,
      allowed: one<{ n: number }>(ctx.db, `SELECT COUNT(*) AS n FROM contacts c WHERE ${ALLOWED}`)!.n, groups: listGroups(ctx, true),
      business: getBrain(ctx).name, stop: hasStopLink(ctx) ? "link" : "reply",
    };
  }

  /** What waits for the owner's yes. An email to a group is not counted: the owner is writing it. */
  count(): { people: number; problem: string | null } {
    const people = all<Row>(this.#ctx.db, "SELECT * FROM followups WHERE on_at IS NOT NULL").reduce((n, f) => { const due = this.#due(f).length; return n + (f.auto && due <= AT_ONCE ? 0 : due); }, 0);
    return { people, problem: one(this.#ctx.db, "SELECT 1 FROM letters WHERE status = 'waiting' LIMIT 1") ? this.#saved().problem : null };
  }
}

const days = z.number().int().min(0).max(1000);
const letter = z.object({ kind: z.enum(LETTER_KIND_KEYS), subject: z.string().max(SUBJECT_LENGTH, "The subject is too long."), text: z.string().max(LETTER_LENGTH, "The email is too long."), group: z.string().max(GROUP_LENGTH).nullable(), days });

export function followUpRoutes(app: Hono<any>, followups: FollowUps, read: <T extends z.ZodType>(c: Context, schema: T) => Promise<z.infer<T>>, param: (c: Context) => number): void {
  const check = z.string().max(60);
  app.get("/api/followups", (c) => c.json(followups.view()));
  app.get("/api/followups/count", (c) => c.json(followups.count()));
  app.post("/api/followups", async (c) => c.json({ id: followups.create(await read(c, letter)) }));
  app.put("/api/followups/settings", async (c) => {
    followups.saveSettings(await read(c, z.object({ accountId: z.number().int().nullable(), daily: z.number().int().min(1, "Allow at least one email a day.").max(50_000) }).partial()));
    return c.json(followups.view());
  });
  app.post("/api/followups/write", async (c) => c.json(await followups.write(await read(c, z.object({ kind: z.enum(LETTER_KIND_KEYS), days, wish: z.string().max(3000), current: z.object({ subject: z.string().max(SUBJECT_LENGTH), text: z.string().max(LETTER_LENGTH) }).optional() })), c.req.raw.signal)));
  app.put("/api/followups/:id", async (c) => {
    followups.update(param(c), await read(c, letter));
    return c.json(followups.view());
  });
  app.delete("/api/followups/:id", (c) => {
    followups.remove(param(c));
    return c.json({ ok: true });
  });
  app.post("/api/followups/:id/send", async (c) => c.json({ count: followups.send(param(c), (await read(c, z.object({ check }))).check) }));
  app.post("/api/followups/:id/skip", async (c) => {
    followups.skip(param(c), (await read(c, z.object({ contact: z.number().int() }))).contact);
    return c.json(followups.view());
  });
  app.post("/api/followups/:id/auto", async (c) => {
    const i = await read(c, z.object({ on: z.boolean(), check }));
    followups.setAuto(param(c), i.on, i.check);
    return c.json(followups.view());
  });
  app.post("/api/followups/:id/on", async (c) => {
    followups.setOn(param(c), (await read(c, z.object({ on: z.boolean() }))).on);
    return c.json(followups.view());
  });
  app.post("/api/followups/:id/stop", (c) => c.json({ count: followups.halt(param(c)) }));
  app.post("/api/followups/:id/test", async (c) => c.json({ to: await followups.test(param(c)) }));
}
