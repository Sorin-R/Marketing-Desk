import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import { setTimeout as pause } from "node:timers/promises";
import type { Hono } from "hono";
import { z } from "zod";
import { APP_NAME } from "../shared/app.ts";
import { NEEDS_YOU, postName } from "../shared/find.ts";
import { checkText } from "../shared/check.ts";
import type { PhoneView, Tell } from "../shared/phone.ts";
import { describeOptions, filesFor, filesInUse, hasOf } from "../shared/options.ts";
import { utcToLocal } from "../shared/time.ts";
import type { Post } from "../shared/types.ts";
import type { Checker } from "./check.ts";
import { createHttp, filePart } from "./connectors/http.ts";
import { PublishError } from "./connectors/types.ts";
import { audit, type Ctx, getSettings, UserError } from "./context.ts";
import { all, one, run, transaction } from "./db.ts";
import { clean, makeCode, sha } from "./link.ts";
import type { Llm } from "./llm/service.ts";
import { mediaByIds, mediaForNetwork, mediaPath, type MediaRow } from "./media.ts";
import { findNetwork } from "./networks.ts";
import { PhoneIdeas, WAITS } from "./phone-ideas.ts";
import { asleep } from "./place.ts";
import { approvePost, contentHash, decideTarget, filesOf, getPost, getPosts, hindrance, type PostRow, type TargetAction, targetRows, withdrawPost } from "./posts.ts";
import type { Publisher } from "./publisher.ts";

const HOST = "api.telegram.org";
const EVERY = 10_000;
/** While somebody still works on a post, a message about every step would only disturb. */
const QUIET = 5 * 60_000;
const CODE_MINUTES = 15;
/** Telegram holds the line open for so many seconds and answers at once when something happens. */
const LISTEN = 50;
const HANDLED = [400, 401, 403, 404, 409, 429];
/** Telegram takes 4096. The rest is for the words that are added after a decision. */
const LONGEST = 3800;
const DAY = 86_400_000;
/** The largest file that Telegram hands to a bot. */
const MOST = 20_000_000;
/** More posts than this at once would only be noise. The next ones come when these are decided. */
const AT_ONCE = 10;
/** Checking posts takes time. After so long, everything else that has to be said gets its turn. */
const CHECKING = 30_000;

export interface Row { token: string; bot: string; chat: number | null; name: string | null; since: number | null; next_update: number; tell: string }
/** One message in Telegram. "open" and, after "Not now", "later": its buttons work. "approved": it can still be taken back. "told": it was only to be read. */
interface Note { about: string; stamp: string; message: number | null; text: string; state: "open" | "later" | "approved" | "told"; at: number }
export interface Button { text: string; callback_data?: string; url?: string; style?: "success" | "danger" }
interface Person { id: number; is_bot?: boolean; first_name?: string; last_name?: string; username?: string }
interface TelegramFile { file_id: string; file_size?: number; mime_type?: string }
export interface Message {
  message_id: number;
  /** Seconds. */
  date: number;
  chat: { id: number; type: string };
  from?: Person;
  text?: string;
  caption?: string;
  photo?: (TelegramFile & { width: number; height: number })[];
  voice?: TelegramFile & { duration: number };
  audio?: TelegramFile & { duration: number };
  document?: TelegramFile;
  video?: TelegramFile;
  video_note?: TelegramFile;
  animation?: TelegramFile;
  media_group_id?: string;
  reply_to_message?: Message;
}
interface Update {
  update_id: number;
  message?: Message;
  callback_query?: { id: string; from: Person; data?: string; message?: { message_id: number; chat: { id: number } } };
}

/** Telegram understood the request and said no. */
export class Refused extends Error {
  readonly status: number;
  readonly said: string;

  constructor(status: number, said: string) {
    super(`Telegram said: ${said}`);
    this.status = status;
    this.said = said;
  }
}

function explain(e: unknown): string {
  if (e instanceof PublishError) return e.message;
  if (!(e instanceof Refused)) return "Something unexpected happened. The details are in the log of the app.";
  if (e.status === 401 || e.status === 404) return "Telegram does not accept the key of your bot any more. Disconnect it here and connect it again.";
  if (e.status === 403) return "Your bot may not write to you. Open its chat in Telegram and press Start or Restart.";
  if (e.status === 409) return "Another program uses the same bot, so the app does not hear what you press. Make a new bot only for this app.";
  return e.message;
}

export const button = (text: string, callback_data: string, style?: Button["style"]): Button => ({ text, callback_data, ...(style && { style }) });
const showWhen = (local: string) => new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", timeZone: "UTC" }).format(new Date(`${local}Z`)).replace(" at ", ", ");
const nameOf = (p: Person) => [[p.first_name, p.last_name].filter(Boolean).join(" "), p.username && `@${p.username}`].filter(Boolean).join(", ").slice(0, 120) || "You";
const EVERYTHING: Tell = { ask: true, problems: true, online: true, ideas: true };

/**
 * Brings what needs the owner to their phone, through a Telegram bot that belongs to them.
 * Rules: only the one person who typed the code of the app can press a button, and a post can be approved only
 * exactly as the message showed it. No AI takes part in that. One may only add a warning to the message. What the owner sends as an idea goes to PhoneIdeas, which can only make drafts.
 */
export class Phone {
  #ctx: Ctx;
  #publisher: Pick<Publisher, "tick">;
  #timer: NodeJS.Timeout | null = null;
  #closing = new AbortController();
  #nap = new AbortController();
  #poll: AbortController | null = null;
  #listening: Promise<void> | null = null;
  #looking: Promise<void> | null = null;
  #code: { hash: string; until: number; code: string } | null = null;
  /** One thing at a time, so that a button and a new message about the same post never cross. */
  #turn: Promise<unknown> = Promise.resolve();
  #deaf: string | null = null;
  #mute: string | null = null;
  #failed = 0;
  #notBefore = 0;
  #ideas: PhoneIdeas;
  #checker: Checker;
  #taken: (token: string) => string | null;
  /** Posts that are checked again before they are shown again. */
  #soon = new Set<Promise<void>>();

  /** taken: the name of another business here that has the bot with this key already. */
  constructor(ctx: Ctx, publisher: Pick<Publisher, "tick">, llm: Llm, checker: Checker, taken: (token: string) => string | null = () => null) {
    this.#taken = taken;
    this.#ctx = ctx;
    this.#publisher = publisher;
    this.#checker = checker;
    this.#ideas = new PhoneIdeas(ctx, llm, {
      signal: this.#closing.signal,
      locked: (work) => this.#locked(work),
      send: (row, text, buttons, silent) => this.#send(row, text, buttons, silent),
      change: (row, message, text, buttons) => this.#change(row, message, text, buttons),
      remove: async (row, message) => void (await this.#ask(this.#key(row), "deleteMessage", { chat_id: row.chat, message_id: message }).catch((e: unknown) => {
        if (!(e instanceof Refused)) throw e;
      })),
      download: (file) => this.#download(file),
      check: (id) => this.#check(id),
      offer: (row, id) => this.#offerNow(row, id),
    });
  }

  start(): void {
    this.#ideas.start();
    this.#timer = setInterval(() => void this.tick(), EVERY);
    this.#listening = this.#listen();
    void this.tick();
  }

  async stop(): Promise<void> {
    if (this.#timer) clearInterval(this.#timer);
    this.#closing.abort();
    this.#nap.abort();
    await Promise.all([this.#listening, this.#looking, ...this.#soon, this.#turn, this.#ideas.stop()]);
  }

  /** Resolves when nothing is being decided or sent. The open line to Telegram is closed, because the other copy needs it now. */
  idle = (): Promise<unknown> => {
    if (asleep(this.#ctx)) this.#poll?.abort();
    return Promise.all([this.#turn, ...this.#soon, this.#ideas.idle()]);
  };

  /* The page in the settings */

  #row = (): Row | null => one<Row>(this.#ctx.db, "SELECT * FROM phone") ?? null;
  #waiting = () => (this.#code && this.#code.until > this.#ctx.now() ? this.#code : null);

  view(): PhoneView {
    const row = this.#row();
    const code = row && row.chat === null ? this.#waiting() : null;
    return {
      bot: row?.bot ?? null, person: row?.chat ? { name: row.name!, since: row.since! } : null,
      code: code && { code: `${code.code.slice(0, 5)}-${code.code.slice(5)}`, until: code.until, link: `https://t.me/${row!.bot}?start=${code.code}` },
      problem: row ? (this.#deaf ?? this.#mute) : null, tell: this.#tell(row), ideas: { missing: this.#ideas.missing(), voice: this.#ideas.hears() },
    };
  }

  /** What was added after the phone was connected is on. */
  #tell = (row: Row | null): Tell => ({ ...EVERYTHING, ...(row ? (JSON.parse(row.tell) as Partial<Tell>) : {}) });

  async connect(input: string): Promise<PhoneView> {
    const token = input.trim();
    if (!/^\d{5,20}:[\w-]{30,60}$/.test(token)) throw new UserError("This is not the key of a bot. It looks like 123456789:AAH4… and comes from BotFather.");
    this.#mustBeFree(token);
    const say = (e: unknown): never => {
      if (e instanceof Refused && (e.status === 401 || e.status === 404)) throw new UserError("Telegram does not know this key. Copy it again from BotFather, from the first number to the last letter.");
      if (e instanceof Refused || e instanceof PublishError) throw new UserError(explain(e), 502);
      throw e;
    };
    const me = await this.#ask<Person>(token, "getMe", {}).catch(say);
    const hook = await this.#ask<{ url?: string }>(token, "getWebhookInfo", {}).catch(say);
    if (hook.url) throw new UserError("This bot already works for another program. Make a new one only for this app.", 409);
    if (this.#row()?.chat) throw new UserError("A phone is connected already. Disconnect it first.", 409);
    this.#mustBeFree(token);
    const { ctx } = this.#here();
    transaction(ctx.db, () => {
      ctx.db.exec("DELETE FROM phone; DELETE FROM phone_notes; DELETE FROM phone_ideas;");
      run(ctx.db, "INSERT INTO phone (id, token, bot, tell) VALUES (1, ?, ?, ?)", ctx.vault.encrypt(token), me.username ?? "", JSON.stringify(EVERYTHING));
    });
    this.#deaf = this.#mute = null;
    return this.newCode();
  }

  /** Telegram gives each message to one listener only, so a shared bot would mix up the businesses. */
  #mustBeFree(token: string): void {
    const other = this.#taken(token);
    if (other !== null) throw new UserError(`This bot already works for ${other}. Every business needs a bot of its own, so that nothing gets mixed up. Make a new one with BotFather.`, 409);
  }
  has = (token: string): boolean => {
    const row = this.#row();
    return row !== null && this.#key(row) === token;
  };

  newCode(): PhoneView {
    const row = this.#row();
    if (!row || row.chat) throw new UserError("Connect your bot first.", 409);
    const code = makeCode();
    this.#code = { code, hash: sha(code), until: this.#ctx.now() + CODE_MINUTES * 60_000 };
    this.#wake();
    return this.view();
  }

  choose(tell: Tell): PhoneView {
    run(this.#ctx.db, "UPDATE phone SET tell = ?", JSON.stringify(tell));
    return this.view();
  }

  async test(): Promise<PhoneView> {
    const row = this.#row();
    if (!row?.chat) throw new UserError("Connect your phone first.", 409);
    try {
      await this.#send(row, `This is a test from ${APP_NAME}. It works.`);
      this.#mute = null;
      this.#failed = this.#notBefore = 0;
    } catch (e) {
      if (e instanceof Refused || e instanceof PublishError) throw new UserError(explain(e), 502);
      throw e;
    }
    return this.view();
  }

  async disconnect(): Promise<PhoneView> {
    const { ctx } = this.#here();
    const row = this.#row();
    if (row?.chat) {
      // A courtesy. If Telegram cannot be reached, the phone is disconnected all the same.
      await this.#send(row, `${APP_NAME} is disconnected and writes nothing here any more. The buttons above do not work now.`).catch(() => undefined);
      audit(ctx, "user", "phone.disconnected", { name: row.name });
    }
    ctx.db.exec("DELETE FROM phone; DELETE FROM phone_notes; DELETE FROM phone_ideas;");
    this.#code = this.#deaf = this.#mute = null;
    this.#poll?.abort();
    return this.view();
  }

  #here() {
    if (asleep(this.#ctx)) throw new UserError("The work is done at another place now. Please load this page again.", 409);
    return { ctx: this.#ctx };
  }

  /* Telegram */

  async #ask<T>(token: string, method: string, input: object | FormData, o: { signal?: AbortSignal; timeout?: number } = {}): Promise<T> {
    const signals = [this.#closing.signal, ...(o.signal ? [o.signal] : [])];
    const http = createHttp({ fetch: (u, i) => this.#ctx.fetch(u, { ...i, signal: AbortSignal.any([...(i?.signal ? [i.signal] : []), ...signals]) }), hosts: [HOST], creds: { token }, secretKeys: ["token"] });
    for (let turn = 1; ; turn++) {
      const reply = await http(`https://${HOST}/bot${token}/${method}`, { ...(input instanceof FormData ? { body: input } : { json: input }), accept: HANDLED, timeout: o.timeout ?? 30_000 });
      const body = reply.json<{ ok: boolean; result: T; description?: string; parameters?: { retry_after?: number } }>();
      if (body.ok) return body.result;
      const wait = body.parameters?.retry_after ?? 5;
      if (reply.status !== 429 || turn > 3 || wait > 60) throw new Refused(reply.status, (body.description ?? "unknown reason").replaceAll(token, "[hidden]").slice(0, 200));
      await pause(wait * 1000, undefined, { signal: this.#closing.signal });
    }
  }

  #key = (row: Row): string => this.#ctx.vault.decrypt(row.token);

  /** A file that the owner sent. Its address holds the key of the bot, so no error may repeat it. */
  async #download(file: string): Promise<Uint8Array> {
    const row = this.#row();
    if (!row) throw new UserError("The phone is not connected any more.", 409);
    const token = this.#key(row);
    const lost = () => new PublishError("retry", "The file could not be loaded from Telegram.");
    const { file_path: path } = await this.#ask<{ file_path?: string }>(token, "getFile", { file_id: file });
    if (!path || !/^[\w./-]+$/.test(path) || path.includes("..")) throw lost();
    try {
      const reply = await this.#ctx.fetch(new URL(`https://${HOST}/file/bot${token}/${path}`), { redirect: "manual", signal: AbortSignal.any([this.#closing.signal, AbortSignal.timeout(120_000)]) });
      if (!reply.ok || !reply.body) throw lost();
      const parts: Uint8Array[] = [];
      let size = 0;
      for await (const part of reply.body) {
        size += part.length;
        if (size > MOST) throw lost();
        parts.push(part);
      }
      return Buffer.concat(parts);
    } catch {
      throw lost();
    }
  }

  async #send(row: Row, text: string, buttons: Button[][] = [], silent = false): Promise<number> {
    const m = await this.#ask<{ message_id: number }>(this.#key(row), "sendMessage", {
      chat_id: row.chat, text, link_preview_options: { is_disabled: true }, disable_notification: silent, ...(buttons.length > 0 && { reply_markup: { inline_keyboard: buttons } }),
    });
    return m.message_id;
  }

  /** Without a text only the buttons change. The owner may have deleted the message, which is no problem. */
  async #change(row: Row, message: number | null, text: string | null, buttons: Button[][] = []): Promise<void> {
    if (message === null) return;
    const about = { chat_id: row.chat, message_id: message, reply_markup: { inline_keyboard: buttons } };
    await this.#ask(this.#key(row), text === null ? "editMessageReplyMarkup" : "editMessageText", text === null ? about : { ...about, text, link_preview_options: { is_disabled: true } }).catch((e: unknown) => {
      if (!(e instanceof Refused && e.status === 400)) throw e;
    });
  }

  /** Shows the pictures and videos of a post. Gives back how many could not be shown. */
  async #pictures(row: Row, media: MediaRow[], silent: boolean): Promise<number> {
    const kind = (m: MediaRow) => (m.mime === "video/mp4" ? "video" : m.mime === "image/gif" ? "animation" : m.mime === "application/pdf" ? "document" : m.size <= 10_000_000 && (m.width ?? 0) + (m.height ?? 0) <= 10_000 ? "photo" : null);
    const groups = [media.filter((m) => ["photo", "video"].includes(kind(m) ?? "")), ...media.filter((m) => ["animation", "document"].includes(kind(m) ?? "")).map((m) => [m])].flatMap((g) => Array.from({ length: Math.ceil(g.length / 10) }, (_, i) => g.slice(i * 10, i * 10 + 10)));
    let hidden = media.filter((m) => kind(m) === null).length;
    for (const group of groups) {
      const form = new FormData();
      form.set("chat_id", String(row.chat));
      form.set("disable_notification", String(silent));
      const one = group.length === 1 ? kind(group[0]!)! : null;
      try {
        for (const [i, m] of group.entries()) form.set(one ?? `file${i}`, await filePart({ mime: m.mime, read: () => fs.readFile(mediaPath(this.#ctx, m)) }), m.name);
        if (!one) form.set("media", JSON.stringify(group.map((m, i) => ({ type: kind(m), media: `attach://file${i}` }))));
        await this.#ask(this.#key(row), one ? `send${one[0]!.toUpperCase()}${one.slice(1)}` : "sendMediaGroup", form, { timeout: 180_000 });
      } catch (e) {
        // A missing file, or one that Telegram does not take. Anything else, such as a broken line, is tried again later.
        if (!(e instanceof Refused && [400, 404].includes(e.status)) && (e as { code?: string }).code !== "ENOENT") throw e;
        hidden += group.length;
      }
    }
    return hidden;
  }

  /* Listening */

  #wake(): void {
    this.#nap.abort();
    this.#nap = new AbortController();
  }

  async #listen(): Promise<void> {
    let failed = 0;
    while (!this.#closing.signal.aborted) {
      let wait = 2_000;
      try {
        // After a failure it asks without waiting, so that a good line is noticed at once.
        if (await this.hear(failed ? 0 : LISTEN)) wait = 0;
        failed = 0;
      } catch (e) {
        if (!(e instanceof Refused || e instanceof PublishError)) console.error("Phone:", e);
        // A computer that wakes up fails once, and a restarted app meets its own old line. Both are over in a moment.
        if (failed > 0) this.#deaf = explain(e);
        wait = Math.min(5_000 * 2 ** failed++, 300_000);
      }
      if (wait) await pause(wait, undefined, { signal: AbortSignal.any([this.#nap.signal, this.#closing.signal]) }).catch(() => undefined);
    }
  }

  /** Asks Telegram once what happened. Gives back false when there is nobody to listen to. */
  async hear(seconds: number): Promise<boolean> {
    const ctx = this.#ctx;
    const row = this.#row();
    if (!row || asleep(ctx) || (row.chat === null && !this.#waiting())) return false;
    const poll = new AbortController();
    this.#poll = poll;
    let updates: Update[];
    try {
      updates = await this.#ask<Update[]>(this.#key(row), "getUpdates", { offset: row.next_update, timeout: seconds, allowed_updates: ["message", "callback_query"] }, { signal: poll.signal, timeout: (seconds + 15) * 1000 });
    } catch (e) {
      if (poll.signal.aborted || this.#closing.signal.aborted) return false;
      throw e;
    } finally {
      this.#poll = null;
    }
    this.#deaf = null;
    for (const u of updates) {
      const same = await this.#locked(async (now) => {
        if (now.token !== row.token) return false;
        try {
          if (u.callback_query) await this.#press(now, u.callback_query);
          else if (u.message) await this.#read(now, u.message);
        } catch (e) {
          // What was decided is saved. Only the answer in Telegram is missing, and one message must not block the next.
          if (!(e instanceof Refused || e instanceof PublishError)) console.error("Phone:", e);
        }
        // Telegram repeats everything until it is asked for a higher number. During a move nothing is ticked off here, so the other copy gets it.
        run(ctx.db, "UPDATE phone SET next_update = ? WHERE token = ?", u.update_id + 1, row.token);
        return true;
      });
      if (!same) return false;
    }
    return true;
  }

  /** Runs when nothing else is being decided or sent, and only while this copy does the work. */
  #locked<T>(work: (row: Row) => Promise<T>): Promise<T | null> {
    const mine = this.#turn.then(async () => {
      const row = this.#row();
      return !row || asleep(this.#ctx) || this.#closing.signal.aborted ? null : work(row);
    });
    this.#turn = mine.catch(() => undefined);
    return mine;
  }

  async #read(row: Row, m: NonNullable<Update["message"]>): Promise<void> {
    const ctx = this.#ctx;
    if (m.chat.type !== "private" || !m.from || m.from.is_bot || m.from.id !== m.chat.id) return;
    if (row.chat !== null) {
      // Anybody can find a bot and write to it. Strangers get no answer.
      if (m.from.id === row.chat) await this.#ideas.take(row, m, this.#tell(row).ideas);
      return;
    }
    const code = this.#waiting();
    const visitor = { ...row, chat: m.chat.id };
    if (!code || sha(clean((m.text ?? "").replace(/^\/start/, ""))) !== code.hash) {
      await this.#send(visitor, `Please send me the code that ${APP_NAME} shows in Settings, Your phone.`);
      return;
    }
    this.#code = null;
    const name = nameOf(m.from);
    transaction(ctx.db, () => {
      run(ctx.db, "UPDATE phone SET chat = ?, name = ?, since = ?", m.chat.id, name, ctx.now());
      // The owner knows about these from the app.
      for (const p of [...this.#troubles(), ...this.#brokenChannels()]) this.#save({ about: p.about, stamp: p.stamp, message: null, text: "", state: "told" });
      audit(ctx, "user", "phone.connected", { name });
    });
    await this.#send(visitor, `Connected. Posts that wait for your yes come here, and I tell you when something goes wrong.${this.#ideas.missing() ? "" : `\n\nYou can also send me an idea for a post, as a text${this.#ideas.hears() ? ", a voice note" : ""} or a photo with a few words. I write the post, and you decide.`}\n\nOnly you can approve here. Other people get no answer from me.`);
  }

  /* What to say */

  tick(): Promise<void> {
    if (asleep(this.#ctx) || this.#ctx.now() < this.#notBefore) return Promise.resolve();
    return (this.#looking ??= this.#look()
      .then(() => {
        this.#failed = 0;
        this.#mute = null;
      }, (e: unknown) => {
        if (this.#closing.signal.aborted) return;
        if (!(e instanceof Refused || e instanceof PublishError)) console.error("Phone:", e);
        if (this.#failed > 0) this.#mute = explain(e);
        this.#notBefore = this.#ctx.now() + Math.min(EVERY * 2 ** this.#failed++, 600_000);
      })
      .finally(() => (this.#looking = null)));
  }

  async #look(): Promise<void> {
    const { db } = this.#ctx;
    if (!this.#row()?.chat) return;
    // The AI takes its time. Nothing here waits for it.
    void this.#ideas.work();
    for (const n of all<Note>(db, "SELECT * FROM phone_notes")) await this.#locked((row) => this.#tidy(row, n.about));
    const tell = this.#tell(this.#row());
    if (tell.problems) {
      for (const p of [...this.#troubles(), ...this.#brokenChannels()]) await this.#once(p.about, () => p.stamp, (row) => this.#report(row, p));
    }
    if (tell.ask) {
      const open = () => one<{ n: number }>(db, "SELECT COUNT(*) n FROM phone_notes WHERE about LIKE 'post:%' AND state = 'open'")!.n;
      const began = this.#ctx.now();
      for (const p of all<{ id: number; updated_at: number }>(db, "SELECT id, updated_at FROM posts WHERE status = 'review' AND updated_at <= ? ORDER BY scheduled_at, id", began - QUIET)) {
        if (open() >= AT_ONCE || this.#ctx.now() - began > CHECKING) break;
        if (this.#note(`post:${p.id}`) || !this.#show(p.id)) continue;
        await this.#check(p.id);
        if (this.#closing.signal.aborted) return;
        // Somebody went on working on it in the meantime.
        if (!one(db, "SELECT id FROM posts WHERE id = ? AND updated_at = ?", p.id, p.updated_at)) continue;
        await this.#once(`post:${p.id}`, () => this.#show(p.id)?.stamp ?? "", (row) => this.#offer(row, p.id));
      }
    }
    if (tell.online) await this.#locked((row) => this.#online(row));
    // The owner switches these on for themselves, on the pages Competitors and Metrics.
    const since = this.#row()?.since ?? 0;
    for (const m of [...(this.#ctx.competitors?.forPhone(since) ?? []), ...(this.#ctx.digests?.forPhone(since) ?? [])]) {
      await this.#once(m.about, () => "told", async (row) => this.#save({ about: m.about, stamp: "told", message: await this.#send(row, m.text.slice(0, LONGEST), this.#link(m.to ?? "/competitors"), this.#night()), text: "", state: "told" }));
    }
  }

  /** What is found goes into the message. It never keeps a post back, so a mistake in here is only written down. Buttons work in the meantime. */
  async #check(id: number): Promise<void> {
    const known = this.#checker.known(id);
    // What went wrong a while ago may work now.
    if (known && known.facts !== "failed") return;
    await this.#checker.post(id).catch((e: unknown) => {
      if (!(e instanceof UserError)) console.error("Check:", e);
    });
  }

  /** One message that Telegram refuses must not hold up all the others, and is not tried again and again. */
  async #once(about: string, stamp: () => string, work: (row: Row) => Promise<void>): Promise<void> {
    if (this.#note(about)) return;
    try {
      await this.#locked(work);
    } catch (e) {
      if (!(e instanceof Refused && e.status === 400) || /chat not found/i.test(e.said)) throw e;
      console.error(`Phone, ${about}:`, e.message);
      this.#save({ about, stamp: stamp(), message: null, text: "", state: "told" });
    }
  }

  #note = (about: string) => one<Note>(this.#ctx.db, "SELECT * FROM phone_notes WHERE about = ?", about) ?? null;
  #forget = (about: string) => void run(this.#ctx.db, "DELETE FROM phone_notes WHERE about = ?", about);
  #save(n: Omit<Note, "at">): void {
    run(this.#ctx.db, "INSERT OR REPLACE INTO phone_notes (about, stamp, message, text, state, at) VALUES (?, ?, ?, ?, ?, ?)", n.about, n.stamp, n.message, n.text, n.state, this.#ctx.now());
  }

  /** At night in the time zone of the business, a waiting post makes no sound. */
  #night(): boolean {
    const hour = Number(utcToLocal(this.#ctx.now(), getSettings(this.#ctx).timezone).slice(11, 13));
    return hour < 8 || hour >= 21;
  }

  /** The app has an address that a phone can open only on a server. */
  #link = (path: string): Button[][] => (this.#ctx.env.publicUrl?.startsWith("https://") ? [[{ text: "Open it in the app", url: `${this.#ctx.env.publicUrl}/b/${this.#ctx.business}${path}` }]] : []);

  /** A post as the message shows it, or null when it cannot be approved now. The stamp changes with everything that would become public. */
  #show(id: number): { text: string; whole: boolean; media: MediaRow[]; stamp: string; when: string | null } | null {
    const ctx = this.#ctx;
    const post = one<PostRow>(ctx.db, "SELECT * FROM posts WHERE id = ?", id);
    if (post?.status !== "review") return null;
    const view = getPost(ctx, id);
    if (hindrance(ctx, view)) return null;
    const open = view.targets.filter((t) => t.status === "idle");
    const place = (t: Post["targets"][number]) => t.networkName + (t.accountLabel ? ` (${t.accountLabel})` : "");
    const auto = open.filter((t) => !t.assisted);
    const byHand = open.filter((t) => t.assisted);
    // A story goes out without its text.
    const texts = [...Map.groupBy(open, (t) => (t.settled.as === "story" ? "" : (t.text ?? view.text).trim()))];
    const when = view.scheduledLocal && showWhen(view.scheduledLocal);
    // Every shape that goes out somewhere, each one once.
    const files = filesInUse({ media: view.media, targets: open });
    const out = open.map((t) => filesOf(ctx, t.network, filesFor(view, t).map((m) => m.id), t.settled));
    const once = (list: (MediaRow | null)[]) => [...new Map(list.flatMap((m) => (m ? [[m.id, m] as const] : []))).values()];
    const shapes = once(out.flatMap((f) => [...f.media, f.story]));
    const covers = once(out.map((f) => f.cover)).filter((m) => !shapes.some((s) => s.id === m.id));
    const papers = once(out.map((f) => f.paper));
    const settings = auto.flatMap((t) => {
      const lines = describeOptions(t.network, t.settled, hasOf(t.paper ? [] : filesFor(view, t)), showWhen).map((l) => `${l.label}: ${l.value}`);
      if (t.media) lines.unshift(t.media.length ? `Its own files: ${t.media.map((m) => m.name).join(", ")}` : "Without pictures and videos");
      if (t.title !== null && t.title.trim() !== view.title.trim()) lines.unshift(`Title: ${t.title}`);
      return lines.length ? [`${place(t)}: ${lines.join("; ")}`] : [];
    });
    const above = shapes.length === 1 ? "the picture or video" : shapes.length === files.length ? `${files.length} pictures or videos` : `${files.length === 1 ? "one picture" : `${files.length} pictures or videos`}, in all shapes for the networks`;
    const described = [...new Set(shapes.map((m) => m.alt.trim()).filter(Boolean))];
    const text = [
      WAITS,
      [
        `When: ${when ?? "as soon as you approve it"}`,
        auto.length > 0 && `Where: ${auto.map(place).join(", ")}`,
        byHand.length > 0 && `You post it by hand on: ${byHand.map(place).join(", ")}`,
        view.title && `Title: ${view.title}`,
        shapes.length + covers.length > 0 && `Above: ${[shapes.length > 0 && above, covers.length > 0 && (covers.length === 1 ? "the cover" : "the covers")].filter(Boolean).join(", and ")}`,
        papers.length > 0 && `With the document: ${papers.map((m) => m.name).join(", ")}`,
        described.length > 0 && `Described for people who cannot see it: ${described.join(" / ")}`,
      ].filter(Boolean).join("\n"),
      ...texts.map(([t, list]) => (texts.length > 1 ? `Only on ${list.map((x) => x.networkName).join(", ")}:\n${t || "(no text)"}` : t || "(no text)")),
      settings.join("\n"),
      open.some((t) => t.marked !== null) && "Links to your website get a mark, so that the app can count visitors.",
    ].filter(Boolean).join("\n\n");
    const targets = targetRows(ctx, id).filter((t) => t.status === "idle");
    const stamp = createHash("sha256").update(JSON.stringify([text, post.created_at, targets.map((t) => [t.id, contentHash(ctx, post, t), view.targets.find((v) => v.id === t.id)?.marked ?? null, view.targets.find((v) => v.id === t.id)?.settled ?? null])])).digest("base64url");
    return { text, whole: text.length <= LONGEST, media: [...shapes, ...covers, ...papers], stamp, when };
  }

  #buttons = (id: number, when: string | null): Button[][] => [[button(when ? "Approve" : "Approve and post now", "yes", "success"), button("Not now", "no")], ...this.#link(`/posts/${id}`)];

  /** The owner waits for it, so it comes at once and with a sound. */
  async #offerNow(row: Row, id: number): Promise<void> {
    await this.#tidy(row, `post:${id}`);
    const post = getPosts(this.#ctx, [id])[0];
    if (post?.status !== "review") return;
    if (this.#show(id)) return this.#offer(row, id, false);
    await this.#send(row, `The post is written, but it cannot go out yet.\n\n${hindrance(this.#ctx, post) ?? ""}\n\n${post.text}`.slice(0, LONGEST) + "\n\nTell me what to change, for example “leave out Instagram”, or open the post in the app.", this.#link(`/posts/${id}`));
  }

  async #offer(row: Row, id: number, silent = this.#night()): Promise<void> {
    const about = `post:${id}`;
    const shown = this.#show(id);
    if (!shown || this.#note(about)) return;
    const hidden = await this.#pictures(row, shown.media, silent);
    // Nobody should approve what they could not see.
    const why = !shown.whole ? "The text is longer than Telegram can show." : hidden ? "Not every file can be shown here." : null;
    const check = this.#checker.known(id);
    const look = check ? checkText(check) : "";
    const apart = shown.text.length + look.length + 2 > LONGEST;
    if (look && apart) await this.#send(row, look, [], silent);
    const post = look && !apart ? shown.text.replace(WAITS, () => `${WAITS}\n\n${look}`) : shown.text;
    const text = why ? `${post.slice(0, LONGEST)}${shown.whole ? "" : " …"}\n\n${why} Please approve this post in the app.` : post;
    const message = await this.#send(row, text, why ? this.#link(`/posts/${id}`) : this.#buttons(id, shown.when), silent);
    this.#save({ about, stamp: shown.stamp, message, text, state: why ? "told" : "open" });
  }

  #troubles() {
    const { db } = this.#ctx;
    const rows = all<{ id: number; post_id: number; status: string; error: string | null; created_at: number }>(
      db, `SELECT t.id, t.post_id, t.status, t.error, p.created_at FROM post_targets t JOIN posts p ON p.id = t.post_id WHERE t.status IN (${NEEDS_YOU.map((s) => `'${s}'`).join(", ")}) ORDER BY t.id`,
    );
    return rows.map((t) => ({ kind: "target" as const, id: t.id, post: t.post_id, about: `target:${t.id}`, stamp: `${t.created_at}/${t.status}/${t.error}` }));
  }

  #brokenChannels() {
    // A warning counts the days, so its words change every day. One message is enough.
    return all<{ id: number; status: string; last_error: string }>(this.#ctx.db, "SELECT id, status, last_error FROM accounts WHERE status = 'error' OR last_error IS NOT NULL ORDER BY id")
      .map((a) => ({ kind: "account" as const, id: a.id, post: 0, about: `account:${a.id}`, stamp: a.status === "error" ? `error/${a.last_error}` : "soon" }));
  }

  async #report(row: Row, p: { kind: "target" | "account"; id: number; post: number; about: string; stamp: string }): Promise<void> {
    if (this.#note(p.about)) return;
    const ctx = this.#ctx;
    if (p.kind === "account") {
      const a = one<{ network: string; label: string; status: string; last_error: string | null }>(ctx.db, "SELECT network, label, status, last_error FROM accounts WHERE id = ?", p.id);
      if (!a) return;
      const text = `${a.status === "error" ? "A channel stopped working" : "A channel needs you soon"}\n\n${findNetwork(ctx, a.network)?.name ?? a.network}, ${a.label}\n${a.last_error ?? ""}\n\nOpen the app and go to Channels.`;
      this.#save({ about: p.about, stamp: p.stamp, message: await this.#send(row, text, this.#link("/channels")), text, state: "told" });
      return;
    }
    const post = getPost(ctx, p.post);
    const t = post.targets.find((x) => x.id === p.id);
    if (!t || !NEEDS_YOU.includes(t.status)) return;
    const where = t.networkName + (t.accountLabel ? ` (${t.accountLabel})` : "");
    const skip = button("Leave it out", "skip");
    const link = this.#link(`/posts/${post.id}`);
    const say = async (title: string, rest: string, buttons: Button[][]) => {
      const text = `${title}\n\n${postName(post)}\n${where}${rest ? `\n\n${rest}` : ""}`.slice(0, LONGEST);
      this.#save({ about: p.about, stamp: p.stamp, message: await this.#send(row, text, [...buttons, ...link]), text, state: "open" });
    };
    if (t.status === "unknown") return say("Please check whether this post is online", t.error ?? "", [[button("It is online", "posted"), button("It is not there: send it", "send")], [skip]]);
    if (t.status !== "assist") return say(t.status === "missed" ? "A post was not sent at its time" : "A post did not go out", t.error ?? "", [[button("Send it now", "send"), skip]]);
    if (!t.assisted) return say("The last step is yours", t.error ?? "", [[button("It is online", "posted"), skip]]);
    // The text comes alone, so that it can be copied with one long press.
    const words = (t.text ?? post.text).trim();
    await this.#pictures(row, mediaForNetwork(mediaByIds(ctx, filesFor(post, t).map((m) => m.id)), t.network, t.settled), false);
    if (words && words.length <= LONGEST) await this.#send(row, words);
    return say("Time to post by hand", words.length > LONGEST ? "The text is too long for Telegram. You find it in the app." : "Everything is above. Copy it into the other app.", [[button("Done", "posted"), skip]]);
  }

  async #online(row: Row): Promise<void> {
    const { db } = this.#ctx;
    const now = this.#ctx.now();
    run(db, "DELETE FROM phone_notes WHERE about LIKE 'online:%' AND at < ?", now - 10 * DAY);
    const sent = all<{ id: number; post_id: number; network: string; remote_url: string | null }>(
      db, `SELECT t.id, t.post_id, t.network, t.remote_url FROM post_targets t WHERE t.status = 'sent' AND t.sent_at >= ?
       AND NOT EXISTS (SELECT 1 FROM post_targets o WHERE o.post_id = t.post_id AND o.status IN ('queued', 'sending')) ORDER BY t.id`, Math.max(row.since!, now - 2 * DAY),
    );
    for (const [post, list] of Map.groupBy(sent, (t) => t.post_id)) {
      const about = `online:${post}`;
      const view = getPost(this.#ctx, post);
      const known = JSON.parse(this.#note(about)?.stamp ?? "[]") as number[];
      const fresh = list.filter((t) => !known.includes(t.id));
      if (!fresh.length) continue;
      const text = `Online now\n\n${postName(view)}\n\n${fresh.map((t) => `${findNetwork(this.#ctx, t.network)?.name ?? t.network}${t.remote_url ? `: ${t.remote_url}` : ""}`).join("\n")}`.slice(0, LONGEST);
      this.#save({ about, stamp: JSON.stringify([...known, ...fresh.map((t) => t.id)]), message: await this.#send(row, text, [], true), text, state: "told" });
    }
  }

  /** Something may have been decided in the app since. Then the buttons go away, and a changed post can be shown again. */
  async #tidy(row: Row, about: string): Promise<void> {
    const ctx = this.#ctx;
    const n = this.#note(about);
    const [kind, id] = about.split(":") as [string, string];
    if (!n || kind === "online") return;
    if (kind === "rivals" || kind === "digest") {
      // Kept only so that nothing is told twice.
      if (n.at < ctx.now() - 60 * DAY) this.#forget(about);
      return;
    }
    if (kind === "account") {
      if (this.#brokenChannels().find((a) => a.about === about)?.stamp !== n.stamp) this.#forget(about);
      return;
    }
    if (kind === "target") {
      if (this.#troubles().find((t) => t.about === about)?.stamp === n.stamp) return;
      if (n.state === "open") await this.#change(row, n.message, `${n.text}\n\nThis is taken care of.`);
      this.#forget(about);
      return;
    }
    const post = one<PostRow>(ctx.db, "SELECT * FROM posts WHERE id = ?", Number(id));
    if (n.state === "approved") {
      if (post?.status === "approved" && targetRows(ctx, post.id).every((t) => t.status === "queued")) return;
      const back = !post ? "The post was deleted." : post.status === "review" || post.status === "draft" ? "The approval was taken back in the app." : null;
      await this.#change(row, n.message, back && `${n.text}\n\n${back}`);
    } else {
      const shown = this.#show(Number(id));
      if (shown?.stamp === n.stamp) return;
      const words = !post ? "The post was deleted." : post.status === "approved" || post.status === "finished" ? "This post is approved."
        : shown ? "This version is out of date." : post.status !== "review" ? "This post was changed in the app."
        : post.scheduled_at !== null && post.scheduled_at < ctx.now() ? "The planned time has passed. Choose a new one in the app." : "This post needs something first. Please open the app.";
      if (n.state !== "told") await this.#change(row, n.message, `${n.text}\n\n${words}`);
    }
    this.#forget(about);
  }

  /* What the owner pressed */

  async #press(row: Row, q: NonNullable<Update["callback_query"]>): Promise<void> {
    if (row.chat === null || q.from.id !== row.chat || q.message?.chat.id !== row.chat) return;
    const { message_id: message } = q.message;
    // The answer ends the little clock on the button. After a while Telegram takes no answer any more, and then none is needed.
    const answer = (text = "", show_alert = false) => this.#ask(this.#key(row), "answerCallbackQuery", { callback_query_id: q.id, text: text.slice(0, 200), show_alert }).catch((e: unknown) => {
      if (!(e instanceof Refused)) throw e;
    });
    const n = one<Note>(this.#ctx.db, "SELECT * FROM phone_notes WHERE message = ? AND state <> 'told'", message);
    if (!n && (await this.#ideas.press(row, message, q.data ?? "", answer))) return;
    if (!n) {
      await answer("This message is out of date. Look for a newer one, or open the app.", true);
      return this.#change(row, message, null);
    }
    const id = Number(n.about.split(":")[1]);
    try {
      if (n.about.startsWith("post:")) await this.#decidePost(row, n, id, q.data ?? "", answer);
      else await this.#decideTarget(row, n, id, q.data ?? "", answer);
    } catch (e) {
      if (!(e instanceof UserError)) throw e;
      await answer(e.message, true);
    }
  }

  async #decidePost(row: Row, n: Note, id: number, pressed: string, answer: (text?: string, alert?: boolean) => Promise<unknown>): Promise<void> {
    const ctx = this.#ctx;
    if (pressed === "undo") {
      if (n.state !== "approved") return void (await answer());
      withdrawPost(ctx, id, "phone");
      this.#save({ ...n, state: "open" });
      const shown = this.#show(id);
      await this.#change(row, n.message, `${n.text}\n\nTaken back. It does not go out.`, shown ? this.#buttons(id, shown.when) : []);
      return void (await answer("Taken back."));
    }
    if (n.state === "approved") return void (await answer("This post is approved already."));
    const shown = this.#show(id);
    if (shown?.stamp !== n.stamp) {
      await answer(shown ? "This post changed in the meantime. Please look at the new version." : "This post cannot be approved here any more.", true);
      await this.#tidy(row, n.about);
      const again: Promise<void> = this.#check(id).then(async () => void (await this.#locked((r) => this.#offer(r, id))))
        .catch((e: unknown) => void (e instanceof Refused || e instanceof PublishError || console.error("Phone:", e))).finally(() => this.#soon.delete(again));
      this.#soon.add(again);
      return;
    }
    if (pressed === "no") {
      this.#save({ ...n, state: "later" });
      await this.#change(row, n.message, `${n.text}\n\nNot now. It waits in the app until you decide.`, [[button(shown.when ? "Approve" : "Approve and post now", "yes")], ...this.#link(`/posts/${id}`)]);
      return void (await answer());
    }
    // A slip of the finger would be public at once, so this asks a second time.
    if (pressed === "yes" && !shown.when) {
      await this.#change(row, n.message, null, [[button("Yes, post it now", "sure", "success"), button("No", "no")]]);
      const over = this.#checker.overToday(id).find((w) => !n.text.includes(w.say));
      return void (await answer(over ? `${over.say} Post it anyway?` : "Really? It goes out at once.", !!over));
    }
    if (pressed !== "yes" && pressed !== "sure") return void (await answer());
    approvePost(ctx, id, "phone");
    this.#save({ ...n, state: "approved" });
    void this.#publisher.tick();
    const off = getSettings(ctx).paused ? " But publishing is stopped in the app right now." : "";
    await this.#change(row, n.message, `${n.text}\n\nApproved. ${shown.when ? `It goes out on ${shown.when}.` : "It goes out now."}${off}`, shown.when ? [[button("Take it back", "undo")]] : []);
    await answer(`Approved.${off}`, !!off);
  }

  async #decideTarget(row: Row, n: Note, id: number, pressed: string, answer: (text?: string, alert?: boolean) => Promise<unknown>): Promise<void> {
    const send = getSettings(this.#ctx).paused ? "It goes out as soon as publishing is on again in the app." : "The app is sending it now.";
    const words: Partial<Record<string, string>> = { send, posted: "Noted as online.", skip: "Left out." };
    const said = words[pressed];
    if (!said) return void (await answer());
    decideTarget(this.#ctx, id, pressed as TargetAction, undefined, "phone");
    // Forgotten, so that a second failure is told again.
    this.#forget(n.about);
    if (pressed === "send") void this.#publisher.tick();
    await this.#change(row, n.message, `${n.text}\n\n${said}`);
    await answer(said);
  }
}

export function phoneRoutes(app: Hono<any>, phone: Phone, read: <T extends z.ZodType>(c: any, schema: T) => Promise<z.infer<T>>): void {
  app.get("/api/phone", (c) => c.json(phone.view()));
  app.post("/api/phone", async (c) => c.json(await phone.connect((await read(c, z.object({ token: z.string().max(200) }))).token)));
  app.post("/api/phone/code", (c) => c.json(phone.newCode()));
  app.put("/api/phone", async (c) => c.json(phone.choose(await read(c, z.object({ ask: z.boolean(), problems: z.boolean(), online: z.boolean(), ideas: z.boolean() })))));
  app.post("/api/phone/test", async (c) => c.json(await phone.test()));
  app.delete("/api/phone", async (c) => c.json(await phone.disconnect()));
}
