import { postName } from "../shared/find.ts";
import type { TargetInput } from "../shared/types.ts";
import { getBrain } from "./brain.ts";
import { PublishError } from "./connectors/types.ts";
import { audit, type Ctx, UserError } from "./context.ts";
import { all, one, run, transaction } from "./db.ts";
import { addPhotos, followIdea, HINT, missingForIdeas } from "./ideas.ts";
import { LlmError } from "./llm/errors.ts";
import type { Llm } from "./llm/service.ts";
import { canHear, hearVoice, listener } from "./llm/speech.ts";
import { addMedia } from "./media.ts";
import { type Button, button, type Message, Refused, type Row } from "./phone.ts";
import { asleep } from "./place.ts";
import { getPosts } from "./posts.ts";

/** What this part needs from the phone. */
export interface Line {
  /** Ends when the app is closed. */
  signal: AbortSignal;
  /** Runs when nothing else is being decided or sent. Gives back null when this copy does not do the work now. */
  locked<T>(work: (row: Row) => Promise<T>): Promise<T | null>;
  send(row: Row, text: string, buttons?: Button[][], silent?: boolean): Promise<number>;
  change(row: Row, message: number | null, text: string | null, buttons?: Button[][]): Promise<void>;
  remove(row: Row, message: number): Promise<void>;
  download(file: string): Promise<Uint8Array>;
  /** Looks for mistakes in a post, so that they can be shown with it. */
  check(post: number): Promise<void>;
  /** Shows a post with its buttons at once, and puts the older message about it out of use. */
  offer(row: Row, post: number): Promise<void>;
}

/**
 * photo: waits for words. waiting: will be read. working: the AI is at it. written: a draft is ready to be shown.
 * sorry: something has to be said. failed: it was said, and "Try again" works. done.
 */
type Status = "photo" | "waiting" | "working" | "written" | "sorry" | "failed" | "done";
interface Voice { id: string; mime: string; seconds: number }
/** What is known so far. It is kept, so that a second try does not pay for the same thing again. */
interface Known { heard?: string; why?: string; again?: boolean; fresh?: boolean; notes?: string[]; waiting?: TargetInput[] }
interface Stored {
  id: number; album: string | null; at: number; seen_at: number; words: string; voice: string | null; photos: string; media: string;
  about: number | null; post_id: number | null; note: number | null; known: string; status: Status;
}

const DAY = 86_400_000;
/** The pictures of an album come one by one. */
const ALBUM = 2_500;
/** So long a photo waits for the words that belong to it. */
const PHOTO_WAITS = 30 * 60_000;
/** Longer recordings are rarely one idea, and every minute costs money. */
const LONGEST = 300;
/** Telegram gives bots nothing larger. */
const LARGEST = 20_000_000;
const IN_LINE = 10;
const PICTURES = ["image/jpeg", "image/png", "image/webp", "image/gif"];

const HELP = `You can send me an idea for a post at any time: a text, a voice note, or a photo with a few words. I write the post, and you get it here with its buttons. Nothing goes out without your yes.\n\n${HINT}`;
const WRITING = "I am writing. This takes about a minute.";
const CLOSED = "The app was closed before this was ready.";

/** Turns what the owner sends to their bot into drafts. One after the other, so that “make it shorter” finds the post it is about. */
export class PhoneIdeas {
  #ctx: Ctx;
  #llm: Llm;
  #line: Line;
  #busy: Promise<void> | null = null;
  #timer: NodeJS.Timeout | null = null;

  constructor(ctx: Ctx, llm: Llm, line: Line) {
    this.#ctx = ctx;
    this.#llm = llm;
    this.#line = line;
  }

  /** What was in work when the app closed may have been paid already, so only the owner starts it again. */
  start(): void {
    run(this.#ctx.db, "UPDATE phone_ideas SET status = 'sorry', known = json_set(known, '$.why', ?, '$.again', json('true')) WHERE status = 'working'", CLOSED);
  }
  async stop(): Promise<void> {
    if (this.#timer) clearTimeout(this.#timer);
    await this.#busy;
  }
  idle = (): Promise<unknown> => Promise.resolve(this.#busy);

  missing = (): string | null => missingForIdeas(this.#ctx, this.#llm);
  hears = (): boolean => listener(this.#llm) !== null;

  #save(id: number, change: Partial<Pick<Stored, "words" | "voice" | "photos" | "media" | "about" | "post_id" | "note" | "status">>, known?: Known): void {
    const set = { ...change, ...(known && { known: JSON.stringify(known) }) };
    const names = Object.keys(set);
    run(this.#ctx.db, `UPDATE phone_ideas SET ${names.map((n) => `${n} = ?`).join(", ")} WHERE id = ?`, ...(Object.values(set) as (string | number | null)[]), id);
  }

  /** The post that the owner most likely means without saying so. */
  #latest(): number | null {
    const { db } = this.#ctx;
    const since = this.#ctx.now() - DAY;
    const own = one<{ id: number }>(db, "SELECT p.id FROM phone_ideas i JOIN posts p ON p.id = i.post_id WHERE i.at > ? AND i.status IN ('written', 'done') ORDER BY i.id DESC LIMIT 1", since);
    if (own) return own.id;
    const open = all<{ about: string }>(db, "SELECT about FROM phone_notes WHERE about LIKE 'post:%' AND state IN ('open', 'later') AND at > ?", since);
    return open.length === 1 ? Number(open[0]!.about.split(":")[1]) : null;
  }

  /* What the owner sends. This is quick, and costs nothing. */

  async take(row: Row, m: Message, on: boolean): Promise<void> {
    const { db } = this.#ctx;
    const say = (text: string) => this.#line.send(row, text, [], true);
    const words = (m.text ?? m.caption ?? "").trim();
    if (!on) return void (await say("You are connected. When a post waits for your yes, it comes here by itself.\n\nIdeas for posts are switched off. You find the switch in the app, in Settings, Your phone."));
    if (/^\/\w/.test(words)) return void (await say(HELP));

    const sound = m.voice ?? m.audio;
    const photo = m.photo?.reduce((a, b) => (b.width * b.height > a.width * a.height ? b : a)) ?? (PICTURES.includes(m.document?.mime_type ?? "") ? m.document : undefined);
    if (!photo && !sound && (m.video || m.video_note || m.animation || m.document)) return void (await say("I can take texts, voice notes and photos here. Please add videos and other files in the app."));
    if (!photo && !sound && (words.match(/\p{L}/gu)?.length ?? 0) < 3) return void (await say(HINT));
    if (sound && !canHear(sound.mime_type ?? "audio/ogg")) return void (await say("I cannot listen to this kind of file. Hold the microphone in Telegram and speak, or type your message."));
    if (sound && sound.duration > LONGEST) return void (await say("This recording is longer than five minutes. Please send a shorter one."));
    if (((sound ?? photo)?.file_size ?? 0) > LARGEST) return void (await say("This file is larger than 20 MB, and Telegram does not hand it over. Please add it in the app."));
    const missing = this.missing() ?? (sound && !this.hears() ? "Voice notes need an AI from OpenAI or Google Gemini. Add one in the app, in Settings, AI models, or type your message." : null);
    if (missing) return void (await say(missing));

    let about: number | null = null;
    if (m.reply_to_message) {
      const note = one<{ about: string; state: string }>(db, "SELECT about, state FROM phone_notes WHERE message = ? AND about LIKE 'post:%'", m.reply_to_message.message_id);
      if (note?.state === "approved") return void (await say("This post is approved. Press “Take it back” under it first. Then tell me what to change."));
      if (note) about = Number(note.about.split(":")[1]);
      else if (m.reply_to_message.from?.is_bot && m.reply_to_message.text?.startsWith(WAITS)) return void (await say("This message is out of date. Please reply to the newest one about this post."));
    }

    const now = this.#ctx.now();
    const album = m.media_group_id ?? null;
    const same = album && one<Stored>(db, "SELECT * FROM phone_ideas WHERE album = ? AND note IS NULL AND status IN ('photo', 'waiting')", album);
    if (same && photo) {
      this.#save(same.id, { photos: JSON.stringify([...(JSON.parse(same.photos) as string[]), photo.file_id]), words: same.words || words, about: same.about ?? about, status: same.words || words || same.about || about ? "waiting" : "photo" });
      run(db, "UPDATE phone_ideas SET seen_at = ? WHERE id = ?", now, same.id);
      return void this.work();
    }
    if (one<{ n: number }>(db, "SELECT COUNT(*) n FROM phone_ideas WHERE status IN ('photo', 'waiting', 'working') AND at > ?", now - DAY)!.n >= IN_LINE) return void (await say("Ten messages are waiting already. Please send this one again when they are done."));

    const status: Status = words || sound || about !== null ? "waiting" : "photo";
    const id = transaction(db, () => {
      run(db, "DELETE FROM phone_ideas WHERE at < ?", now - 30 * DAY);
      if (status === "waiting") audit(this.#ctx, "phone", "idea.sent");
      return run(
        db, "INSERT INTO phone_ideas (album, at, seen_at, words, voice, photos, media, about, known, status) VALUES (?, ?, ?, ?, ?, ?, '[]', ?, '{}', ?)",
        album, Math.min(m.date * 1000, now), now, words, sound ? JSON.stringify({ id: sound.file_id, mime: sound.mime_type ?? "audio/ogg", seconds: sound.duration } satisfies Voice) : null,
        JSON.stringify(photo ? [photo.file_id] : []), about, status,
      ).id;
    });
    // An answer at once. If it does not get through, the idea is kept all the same.
    if (status === "waiting" && !album) this.#save(id, { note: await say(WRITING) });
    void this.work();
  }

  /** Gives back false when this message is none of this part. */
  async press(row: Row, message: number, pressed: string, answer: (text?: string, alert?: boolean) => Promise<unknown>): Promise<boolean> {
    const i = one<Stored>(this.#ctx.db, "SELECT * FROM phone_ideas WHERE note = ?", message);
    if (!i) return false;
    const again = pressed === "again" && i.status === "failed";
    if (!again && !(pressed === "into" && i.status === "photo")) {
      await answer("This message is out of date.", true);
      await this.#line.change(row, message, null);
      return true;
    }
    this.#save(i.id, { status: "waiting" });
    void this.work();
    await this.#line.change(row, message, again ? WRITING : "I put it into the post.");
    await answer();
    return true;
  }

  /* The work, one message after the other */

  work(): Promise<void> {
    return (this.#busy ??= this.#run()
      .catch((e: unknown) => {
        // The line to Telegram is broken. Everything is kept, and the next round goes on here.
        if (!(e instanceof PublishError) && !this.#line.signal.aborted) console.error("Phone, ideas:", e);
      })
      .finally(() => (this.#busy = null)));
  }

  async #run(): Promise<void> {
    const ctx = this.#ctx;
    while (!this.#line.signal.aborted && !asleep(ctx)) {
      const next = one<Stored>(ctx.db, "SELECT * FROM phone_ideas WHERE status IN ('waiting', 'written', 'sorry') OR (status = 'photo' AND note IS NULL) ORDER BY id LIMIT 1");
      if (!next) return;
      const wait = next.album && next.note === null ? next.seen_at + ALBUM - ctx.now() : 0;
      if (wait > 0) {
        if (this.#timer) clearTimeout(this.#timer);
        this.#timer = setTimeout(() => void this.work(), wait);
        return;
      }
      const done = next.status === "photo" ? this.#ask(next) : next.status === "waiting" ? this.#write(next) : next.status === "written" ? this.#show(next) : this.#sorry(next);
      if (!(await done)) return;
    }
  }

  /** A photo without words. */
  async #ask(i: Stored): Promise<boolean> {
    // The words are here already, so there is nothing to ask.
    if (one(this.#ctx.db, "SELECT id FROM phone_ideas WHERE id > ? AND status = 'waiting' AND photos = '[]'", i.id)) {
      this.#save(i.id, { note: 0 });
      return true;
    }
    const post = getPosts(this.#ctx, [this.#latest() ?? -1]).find((p) => p.status === "review" || p.status === "draft");
    const many = (JSON.parse(i.photos) as string[]).length;
    const name = post && postName(post);
    const note = await this.#line.locked((row) => this.#line.send(
      row, `Got ${many === 1 ? "the photo" : `${many} photos`}. Now tell me in a text or a voice note what the post should say.${name ? "\n\nOr does it belong to the post that waits already?" : ""}`,
      name ? [[button(`Put it into “${name.length > 30 ? `${name.slice(0, 30).trimEnd()}…` : name}”`, "into")]] : [],
    ));
    if (note === null) return false;
    this.#save(i.id, { note, about: post?.id ?? null });
    return true;
  }

  async #write(i: Stored): Promise<boolean> {
    const known = JSON.parse(i.known) as Known;
    if (i.note === null) {
      const note = await this.#line.locked((row) => this.#line.send(row, WRITING, [], true));
      if (note === null) return false;
      this.#save(i.id, { note });
      i.note = note;
    }
    this.#save(i.id, { status: "working" });
    try {
      const made = await this.#make(i, known);
      if (made.post) this.#save(i.id, { status: "written", post_id: made.post.id }, { ...known, why: undefined, again: undefined, fresh: made.fresh, notes: made.notes, waiting: made.waiting });
      else this.#save(i.id, { status: "sorry" }, { ...known, why: made.why, again: false });
    } catch (e) {
      // While the app closes, nothing can be said any more. That happens at the next start.
      if (this.#line.signal.aborted) return false;
      const clear = e instanceof LlmError || e instanceof UserError || e instanceof PublishError || e instanceof Refused;
      if (!clear) console.error("Phone, ideas:", e);
      this.#save(i.id, { status: "sorry" }, { ...known, why: `This did not work. ${clear ? e.message : "Something went wrong inside the app."}`, again: true });
    }
    return true;
  }

  async #make(i: Stored, known: Known) {
    const ctx = this.#ctx;
    const { signal } = this.#line;
    if (i.voice) {
      const { id, mime, seconds } = JSON.parse(i.voice) as Voice;
      const heard = await hearVoice(this.#llm, { mime, seconds, bytes: await this.#line.download(id) }, [getBrain(ctx).name], signal);
      if (!heard) return { post: null, why: "I could not hear any words. Please record it again, or type your message." };
      known.heard = heard;
      i.words = [i.words, heard].filter(Boolean).join("\n");
      this.#save(i.id, { words: i.words, voice: null }, known);
      await this.#line.locked((row) => this.#line.change(row, i.note, `${quote(heard)}\n\n${WRITING}`));
    }
    let photos = JSON.parse(i.photos) as string[];
    const media = JSON.parse(i.media) as number[];
    if (!photos.length && !media.length) {
      const earlier = all<Stored>(ctx.db, "SELECT * FROM phone_ideas WHERE status = 'photo' AND id < ? AND at > ? ORDER BY id", i.id, i.at - PHOTO_WAITS);
      photos = earlier.flatMap((e) => JSON.parse(e.photos) as string[]);
      transaction(ctx.db, () => {
        this.#save(i.id, { photos: JSON.stringify(photos) });
        for (const e of earlier) run(ctx.db, "DELETE FROM phone_ideas WHERE id = ?", e.id);
      });
      for (const e of earlier) if (e.note) await this.#line.locked((row) => this.#line.change(row, e.note, null));
    }
    while (photos.length) {
      const item = await addMedia(ctx, "Photo from your phone", await this.#line.download(photos[0]!));
      media.push(item.id);
      photos = photos.slice(1);
      this.#save(i.id, { photos: JSON.stringify(photos), media: JSON.stringify(media) });
    }
    if (!i.words) return addPhotos(ctx, i.about, media, this.#leftOut(i.about));
    return followIdea(ctx, this.#llm, { words: i.words, at: i.at, media, about: i.about, latest: this.#latest() }, signal);
  }

  /** Channels that this post did not get because it had no picture. */
  #leftOut(post: number | null): TargetInput[] {
    const i = one<{ known: string }>(this.#ctx.db, "SELECT known FROM phone_ideas WHERE post_id = ? AND status IN ('written', 'done') ORDER BY id DESC LIMIT 1", post);
    return (i && (JSON.parse(i.known) as Known).waiting) ?? [];
  }

  async #show(i: Stored): Promise<boolean> {
    if (i.post_id !== null) await this.#line.check(i.post_id);
    if (this.#line.signal.aborted) return false;
    const { heard, fresh, notes = [] } = JSON.parse(i.known) as Known;
    return this.#tell(i, "done", async (row) => {
      // The owner may have deleted it on the screen a moment ago.
      if (i.post_id === null) return this.#line.change(row, i.note, "The post was deleted in the meantime.");
      await this.#line.change(row, i.note, [heard && quote(heard), fresh ? "Here is your post." : "Here is the new version.", ...notes].filter(Boolean).join("\n\n"));
      await this.#line.offer(row, i.post_id);
    });
  }

  async #sorry(i: Stored): Promise<boolean> {
    const { heard, why = "", again } = JSON.parse(i.known) as Known;
    return this.#tell(i, again ? "failed" : "done", async (row) => {
      if (i.note) await this.#line.remove(row, i.note);
      this.#save(i.id, { note: await this.#line.send(row, [heard && quote(heard), why].filter(Boolean).join("\n\n"), again ? [[button("Try again", "again")]] : []) });
    });
  }

  /** What Telegram refuses is not tried again and again. The draft waits in the app. */
  async #tell(i: Stored, after: Status, work: (row: Row) => Promise<void>): Promise<boolean> {
    try {
      if ((await this.#line.locked(async (row) => (await work(row), true))) === null) return false;
    } catch (e) {
      if (!(e instanceof Refused)) throw e;
      console.error("Phone, ideas:", e.message);
    }
    this.#save(i.id, { status: after });
    return true;
  }
}

const quote = (heard: string): string => `I heard: “${heard.length > 1000 ? `${heard.slice(0, 1000)}…` : heard}”`;
/** How every message begins that asks for a yes. */
export const WAITS = "A post waits for your yes";
