import type { Context, Hono } from "hono";
import { z } from "zod";
import { ADDRESS } from "../shared/contacts.ts";
import { dayAfter, DIGEST_AT, type DigestChannel, type DigestData, type DigestKind, type DigestSettings, type DigestsView, type DigestView, lastPeriod, NO_DIGEST, periodBefore } from "../shared/digest.ts";
import { hasResponses, responses, sumUp, WATCH_DAYS } from "../shared/results.ts";
import { localToUtc, utcToLocal } from "../shared/time.ts";
import { listAccounts } from "./accounts.ts";
import { getBrain } from "./brain.ts";
import { letterHtml, mailProblem, mailTransport } from "./connectors/email.ts";
import { audit, type Ctx, getSettings, UserError } from "./context.ts";
import { all, one, run } from "./db.ts";
import type { ForPhone } from "./events.ts";
import { findNetwork } from "./networks.ts";
import { asleep } from "./place.ts";
import { compare, groups, load, snapshots } from "./results.ts";
import { mailAccount, ownAddress } from "./tools/mailer.ts";

const EVERY = 60_000;
const DAY = 86_400_000;
const TRIES = 5;
const KEPT = 60;
/** YouTube allows no sums and no comparing with other networks. */
const APART = ["youtube"];

interface Row { id: number; kind: DigestKind; from_day: string; to_day: string; at: number; data: string; phone: number; mail: string | null; tries: number; mail_at: number }

const number = (n: number) => n.toLocaleString("en");
const many = (n: number, one: string, more = `${one}s`) => `${number(n)} ${n === 1 ? one : more}`;
const showDay = (day: string, more: Intl.DateTimeFormatOptions = { day: "numeric", month: "long" }) => new Intl.DateTimeFormat("en-GB", { ...more, timeZone: "UTC" }).format(Date.parse(`${day}T12:00:00Z`));
const titleOf = (r: Pick<Row, "kind" | "from_day" | "to_day">) => (r.kind === "month" ? showDay(r.from_day, { month: "long", year: "numeric" }) : `${showDay(r.from_day)} to ${showDay(r.to_day)}`);
const change = (now: number | null, before: number | null): string => {
  if (now === null || !before) return "";
  const by = Math.round((now / before - 1) * 100);
  return by === 0 ? ", as before" : `, ${Math.abs(by)}% ${by > 0 ? "more" : "less"} than before`;
};

/** Counts how the own channels did in a week or a month. No AI takes part in it. Only the owner gets it: in the app, on the own phone, and at one address that they typed in. */
export class Digests {
  #ctx: Ctx;
  #timer: NodeJS.Timeout | null = null;
  #sending: Promise<void> | null = null;

  constructor(ctx: Ctx) {
    this.#ctx = ctx;
  }
  start(): void {
    // Nobody knows whether this one arrived, so only the owner sends it again.
    run(this.#ctx.db, "UPDATE digests SET mail = 'The app was closed while it was sent. It may have arrived.' WHERE mail = 'sending'");
    this.#timer = setInterval(() => void this.tick(), EVERY);
    void this.tick();
  }
  async stop(): Promise<void> {
    if (this.#timer) clearInterval(this.#timer);
    await this.idle();
  }
  idle = (): Promise<unknown> => Promise.allSettled([this.#sending]);

  tick(): Promise<void> {
    if (asleep(this.#ctx)) return Promise.resolve();
    try {
      const s = this.settings();
      if (s.every !== "off") {
        const period = lastPeriod(s.every, this.#today());
        if (this.#ctx.now() >= this.#due(period.to) && !one(this.#ctx.db, "SELECT 1 FROM digests WHERE kind = ? AND from_day = ?", s.every, period.from)) this.#make(s.every, period, s);
      }
    } catch (e) {
      console.error("Report:", e);
    }
    return this.#send();
  }
  #zone = () => getSettings(this.#ctx).timezone;
  #today = () => utcToLocal(this.#ctx.now(), this.#zone()).slice(0, 10);
  /** On the morning after its last day. */
  #due = (to: string) => localToUtc(`${dayAfter(to)}T${DIGEST_AT}`, this.#zone());

  settings(): DigestSettings {
    const row = one<{ value: string }>(this.#ctx.db, "SELECT value FROM settings WHERE key = 'digest'");
    return { ...NO_DIGEST, ...(row ? (JSON.parse(row.value) as Partial<DigestSettings>) : {}) };
  }
  choose(next: DigestSettings): void {
    if (next.email && !ADDRESS.test(next.email)) throw new UserError("This is not a valid email address.");
    if (next.email && !mailAccount(this.#ctx, null)) throw new UserError("Connect your email on the page Channels first.");
    run(this.#ctx.db, "INSERT INTO settings VALUES ('digest', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", JSON.stringify(next));
    audit(this.#ctx, "user", "digest.settings", { every: next.every, phone: next.phone, email: !!next.email });
    void this.tick();
  }

  #make(kind: DigestKind, period: { from: string; to: string }, s: DigestSettings | null): number {
    const { db, now } = this.#ctx, data = JSON.stringify(this.count(kind, period));
    const { id } = one<{ id: number }>(db,
      "INSERT INTO digests (kind, from_day, to_day, at, data, phone, mail, mail_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(kind, from_day) DO UPDATE SET at = excluded.at, data = excluded.data RETURNING id",
      kind, period.from, period.to, now(), data, Number(!!s?.phone), s?.email ? "wait" : null, now())!;
    run(db, "DELETE FROM digests WHERE id NOT IN (SELECT id FROM digests ORDER BY from_day DESC, id DESC LIMIT ?)", KEPT);
    return id;
  }
  /** The owner wants to see it now. Nothing is sent. */
  now(kind: DigestKind): void {
    this.#make(kind, lastPeriod(kind, this.#today()), null);
  }
  remove(id: number): void {
    const r = one<Row>(this.#ctx.db, "SELECT * FROM digests WHERE id = ?", id);
    if (!r) return;
    // Without this, the app would make the newest one again a minute later.
    if (this.settings().every === r.kind && lastPeriod(r.kind, this.#today()).from === r.from_day) throw new UserError("This is the newest report. You can delete it when the next one is there.", 409);
    run(this.#ctx.db, "DELETE FROM digests WHERE id = ?", id);
  }

  count(kind: DigestKind, { from, to }: { from: string; to: string }): DigestData {
    const ctx = this.#ctx, zone = this.#zone(), now = ctx.now(), earlier = periodBefore(kind, from);
    const start = (day: string) => localToUtc(`${day}T00:00`, zone), end = start(dayAfter(to));
    const rows = load(ctx, Math.max(WATCH_DAYS, Math.ceil((now - start(earlier.from)) / DAY) + 1)), open = rows.filter((r) => !APART.includes(r.network));
    const inside = (list: typeof rows, a: number, b: number) => list.filter((r) => r.sentAt >= a && r.sentAt < b);
    const mine = inside(open, start(from), end), before = inside(open, start(earlier.from), start(from)), count = (list: typeof rows) => new Set(list.map((r) => r.postId)).size;
    const scored = compare(open.filter((r) => r.sentAt > now - WATCH_DAYS * DAY)).scored, ratio = new Map(scored.map((s) => [s.row.targetId, s.ratio]));

    const byChannel = Map.groupBy(inside(rows, start(from), end), (r) => r.channel), accounts = listAccounts(ctx);
    const known = accounts.map((a): DigestChannel => {
      const list = byChannel.get(`${a.network}/${a.id}`) ?? [], apart = APART.includes(a.network);
      byChannel.delete(`${a.network}/${a.id}`);
      const days = apart ? [] : snapshots(ctx, a.id, start(from) - 2 * DAY).filter((s) => s.day <= dayAfter(to)).flatMap((s) => { const value = s.numbers.now.followers; return value === undefined ? [] : [{ day: s.day, value }]; });
      const first = days.findLast((d) => d.day <= from) ?? days[0], last = days.at(-1), sums = sumUp(apart ? [] : list);
      return { name: findNetwork(ctx, a.network)?.name ?? a.network, label: a.label, posts: list.length, views: sums.views, responses: sums.responses, followers: last?.value ?? null, gained: first && last && first !== last ? last.value - first.value : null, ...(apart && { apart: true as const }) };
    });
    const others = [...byChannel.values()].map((list): DigestChannel => { const apart = APART.includes(list[0]!.network), s = sumUp(apart ? [] : list); return { name: list[0]!.networkName, label: list[0]!.accountLabel, posts: list.length, views: s.views, responses: s.responses, followers: null, gained: null, ...(apart && { apart: true as const }) }; });
    const gained = known.flatMap((c) => c.gained ?? []);
    return {
      posts: count(inside(rows, start(from), end)), postsBefore: count(inside(rows, start(earlier.from), start(from))), now: sumUp(mine), before: sumUp(before), gained: gained.length ? gained.reduce((a, b) => a + b, 0) : null,
      channels: [...known, ...others].filter((c) => c.posts || c.followers !== null).sort((a, b) => (b.responses ?? -1) - (a.responses ?? -1) || b.posts - a.posts),
      // A post that did well in several channels stands here once, with its best channel. Weak ones are left out.
      best: mine.filter((r) => r.result && hasResponses(r.result.numbers) && responses(r.result.numbers) > 0).map((r) => ({ postId: r.postId, name: r.name, networkName: r.networkName, views: r.result!.numbers.views ?? null, responses: responses(r.result!.numbers), change: ratio.has(r.targetId) ? ratio.get(r.targetId)! - 1 : null }))
        .sort((a, b) => (b.change ?? -9) - (a.change ?? -9) || b.responses - a.responses).filter((b, i, l) => l.findIndex((x) => x.postId === b.postId) === i).filter((b, i) => !i || (b.change ?? 0) > -0.05).slice(0, 3),
      next: this.#next(scored),
    };
  }

  #next(scored: Parameters<typeof groups>[0]): DigestData["next"] {
    const { db, now } = this.#ctx, n = (sql: string, ...args: (string | number)[]) => one<{ n: number }>(db, sql, ...args)!.n;
    const planned = n("SELECT COUNT(*) n FROM posts WHERE status = 'approved' AND scheduled_at > ? AND scheduled_at < ?", now(), now() + 7 * DAY), waiting = n("SELECT COUNT(*) n FROM posts WHERE status = 'review'");
    const best = groups(scored).flatMap((g) => g.items.map((i) => ({ ...i, title: g.title }))).sort((a, b) => b.change - a.change)[0];
    return [
      ...(waiting ? [{ text: `${many(waiting, "draft")} ${waiting === 1 ? "waits" : "wait"} for your yes.`, to: "/posts?state=review" }] : []),
      planned ? { text: `${many(planned, "post is", "posts are")} planned for the next 7 days.`, to: "/calendar" } : { text: "Nothing is planned for the next 7 days.", to: "/plan" },
      ...(best && best.change >= 0.15 ? [{ text: `What works for you: ${best.title === "Day of the week" ? best.label : best.label[0]!.toLowerCase() + best.label.slice(1)}. These ${best.posts} posts got ${Math.round(best.change * 100)}% more responses than your others in 90 days.`, to: "/metrics" }] : []),
    ];
  }

  // Where it goes

  #lines(r: Row): string[] {
    const d = JSON.parse(r.data) as DigestData;
    return [
      d.posts ? `${many(d.posts, "post")} went online (${d.postsBefore} the ${r.kind} before).` : `No post went online (${d.postsBefore} the ${r.kind} before).`,
      ...(d.now.views === null ? [] : [`Views: ${number(d.now.views)}${change(d.now.views, d.before.views)}`]),
      ...(d.now.responses === null ? [] : [`Responses: ${number(d.now.responses)}${change(d.now.responses, d.before.responses)}`]),
      ...(d.gained === null ? [] : [`New followers: ${d.gained > 0 ? "+" : ""}${number(d.gained)}`]),
    ];
  }
  #title = (r: Row) => `Your ${r.kind}: ${titleOf(r)}`;
  #best = (d: DigestData) => d.best.map((b) => `${b.name} (${b.networkName}, ${many(b.responses, "response")})`);

  /** For the Telegram bot of the owner. Only reports that came by themselves. */
  forPhone(connected: number): ForPhone[] {
    return all<Row>(this.#ctx.db, "SELECT * FROM digests WHERE phone = 1 AND at >= ? AND at > ? ORDER BY id", connected, this.#ctx.now() - 3 * DAY).map((r) => {
      const d = JSON.parse(r.data) as DigestData, best = this.#best(d);
      return { about: `digest:${r.id}`, to: `/metrics/reports?id=${r.id}`, text: [this.#title(r), this.#lines(r).join("\n"), best.length ? `Best posts:\n${best.map((b) => `• ${b}`).join("\n")}` : "", d.next.map((t) => t.text).join("\n")].filter(Boolean).join("\n\n") };
    });
  }

  /** The owner sends one again, or sends one that was not sent. */
  async mail(id: number): Promise<void> {
    if (!this.settings().email) throw new UserError("First enter your email address, and save it.");
    if (!run(this.#ctx.db, "UPDATE digests SET mail = 'wait', tries = 0, mail_at = 0 WHERE id = ? AND COALESCE(mail, '') <> 'sending'", id).changes) throw new UserError("This report is being sent already, or it is gone.", 409);
    await this.#sending;
    await this.#send();
  }
  #send(): Promise<void> {
    return (this.#sending ??= this.#letters().catch((e: unknown) => console.error("Report:", e)).finally(() => (this.#sending = null)));
  }
  async #letters(): Promise<void> {
    const ctx = this.#ctx, { db } = ctx;
    for (const r of all<Row>(db, "SELECT * FROM digests WHERE mail = 'wait' AND mail_at <= ? ORDER BY id", ctx.now())) {
      const set = (mail: string, wait = 0) => run(db, "UPDATE digests SET mail = ?, tries = tries + 1, mail_at = ? WHERE id = ?", mail, ctx.now() + wait, r.id);
      const to = this.settings().email, account = mailAccount(ctx, null);
      if (!to || !account) { set(to ? "Your email is no longer connected. Connect it on the page Channels." : "There is no address to send it to."); continue; }
      const mail = mailTransport(account.creds);
      try {
        run(db, "UPDATE digests SET mail = 'sending' WHERE id = ?", r.id);
        const { html, text } = this.#letter(r);
        await mail.sendMail({ from: { name: "Marketing Desk", address: ownAddress(account.creds) }, to, subject: this.#title(r), text, html });
        set("done");
      } catch (e) {
        const known = mailProblem(e);
        if (known.kind === "retry" && r.tries + 1 < TRIES) set("wait", 30 * 60_000);
        else set(known.message);
      } finally {
        mail.close();
      }
    }
  }
  #letter(r: Row): { html: string; text: string } {
    const d = JSON.parse(r.data) as DigestData, esc = (s: string) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;"), dash = (n: number | null) => (n === null ? "–" : number(n));
    const list = (items: string[]) => `<ul>${items.map((i) => `<li>${esc(i)}</li>`).join("")}</ul>`, cell = "padding:6px 10px 6px 0;border-bottom:1px solid #ddd;text-align:left";
    const base = this.#ctx.env.publicUrl?.startsWith("https://") ? `${this.#ctx.env.publicUrl}/b/${this.#ctx.business}/metrics/reports?id=${r.id}` : null;
    const table = `<table style="border-collapse:collapse;width:100%"><tr>${["Channel", "Posts", "Views", "Responses", "Followers"].map((h) => `<th style="${cell}">${h}</th>`).join("")}</tr>${d.channels.map((c) => `<tr>${[esc(c.name + (c.label ? `, ${c.label}` : "")), number(c.posts), dash(c.views), dash(c.responses), dash(c.followers) + (c.gained ? ` (${c.gained > 0 ? "+" : ""}${number(c.gained)})` : "")].map((v) => `<td style="${cell}">${v}</td>`).join("")}</tr>`).join("")}</table>`;
    const best = this.#best(d), next = d.next.map((t) => t.text), business = getBrain(this.#ctx).name, foot = "Your own Marketing Desk sends this report to you. To stop it, open the page Metrics, then Reports.";
    return {
      html: letterHtml(`<h1 style="font-size:22px">${esc(this.#title(r))}</h1>${business ? `<p>${esc(business)}</p>` : ""}${list(this.#lines(r))}${d.channels.length ? table : ""}${best.length ? `<h2 style="font-size:18px">Best posts</h2>${list(best)}` : ""}<h2 style="font-size:18px">Next</h2>${list(next)}${base ? `<p><a href="${base}">Open it in the app</a></p>` : ""}`, foot),
      text: [this.#title(r), business, this.#lines(r).join("\n"), d.channels.map((c) => `${c.name}${c.label ? `, ${c.label}` : ""}: ${many(c.posts, "post")}, ${dash(c.views)} views, ${dash(c.responses)} responses`).join("\n"), best.length ? `Best posts:\n${best.join("\n")}` : "", next.join("\n"), base ?? "", `--\n${foot}`].filter(Boolean).join("\n\n"),
    };
  }

  view(): DigestsView {
    const ctx = this.#ctx, zone = this.#zone(), settings = this.settings();
    let next: string | null = null;
    if (settings.every !== "off") {
      // The day after today's period, until a morning is found that is still to come.
      for (let day = this.#today(), i = 0; next === null && i < 40; day = dayAfter(day), i++) { const p = lastPeriod(settings.every, day); if (dayAfter(p.to) === day && this.#due(p.to) > ctx.now()) next = `${day}T${DIGEST_AT}`; }
    }
    return {
      settings, nextLocal: next, can: { phone: !!one(ctx.db, "SELECT 1 FROM phone WHERE chat IS NOT NULL"), email: listAccounts(ctx).some((a) => a.network === "email") },
      list: all<Row>(ctx.db, "SELECT * FROM digests ORDER BY from_day DESC, id DESC").map((r): DigestView => ({
        id: r.id, kind: r.kind, from: r.from_day, to: r.to_day, madeLocal: utcToLocal(r.at, zone), data: JSON.parse(r.data) as DigestData,
        mail: r.mail === null ? null : r.mail === "wait" || r.mail === "sending" || r.mail === "done" ? { state: r.mail, note: "" } : { state: "failed", note: r.mail },
      })),
    };
  }
}

export function digestRoutes(app: Hono<any>, digests: Digests, read: <T extends z.ZodType>(c: Context, schema: T) => Promise<z.infer<T>>, param: (c: Context) => number): void {
  const kind = z.enum(["week", "month"]);
  app.get("/api/digests", (c) => c.json(digests.view()));
  app.post("/api/digests", async (c) => { digests.now((await read(c, z.object({ kind }))).kind); return c.json(digests.view()); });
  app.put("/api/digests/settings", async (c) => { digests.choose(await read(c, z.object({ every: z.enum(["off", "week", "month"]), phone: z.boolean(), email: z.string().trim().max(200) }))); return c.json(digests.view()); });
  app.post("/api/digests/:id/mail", async (c) => { await digests.mail(param(c)); return c.json(digests.view()); });
  app.delete("/api/digests/:id", (c) => { digests.remove(param(c)); return c.json(digests.view()); });
}
