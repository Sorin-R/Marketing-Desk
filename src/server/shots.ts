import fs from "node:fs/promises";
import type { ReadableStream as Stream } from "node:stream/web";
import { RATIO, FIRST_LIMIT, type Maker, type Shot, type ShotModel, type ShotOrder, type ShotState, type ShotView, type Tune, type TuneView } from "../shared/shots.ts";
import { shapeOf } from "../shared/pictures.ts";
import { showUsd } from "../shared/money.ts";
import type { Connection } from "../shared/types.ts";
import { getBrain } from "./brain.ts";
import { audit, type Ctx, getSettings, saveSettings, UserError } from "./context.ts";
import { all, one, run } from "./db.ts";
import { canCompose, compose, COMPOSES, TUNES } from "./llm/composer.ts";
import { LlmError } from "./llm/errors.ts";
import { type Begun, canFilm, filmer, filmError, type FilmOrder, refused } from "./llm/filming.ts";
import type { Llm } from "./llm/service.ts";
import type { Target } from "./llm/types.ts";
import { addClip, getMedia, mediaPath, removeMedia } from "./media.ts";
import { addMusic, mp3Seconds } from "./music.ts";
import { asleep } from "./place.ts";

interface Row {
  id: number; state: ShotState; connection_id: number; model: string; name: string; idea: string; shape: ShotOrder["shape"]; seconds: number; size: string;
  photo: number | null; cost: number; used: number | null; job: string | null; next_at: number; error: string | null; media_id: number | null; at: number;
}
const EVERY = 5_000;
/** The services ask for some patience. */
const AGAIN = 15_000;
const AT_ONCE = 2;
const GIVE_UP = 24 * 3_600_000;
const MAX_PHOTO = 14_000_000;
const LISTS_LAST = 10 * 60_000;
const LOST = "Nobody knows whether this video was made, because the app or the connection stopped at the wrong moment. It may have cost you money. Look in your account at the service before you order it again.";

const HONEST = "Keep it honest and natural: no prices, discounts, awards, certificates or claims. No logos or products of other companies. No famous people. No captions or subtitles.";

/** The whole order for the service. */
export function shotPrompt(o: ShotOrder, about: string): string {
  return [
    o.photo === null ? "Make one short video for a business to post on social media." : "Bring this photo to life as one short video for a business. Show its product, place and people as they really are: same forms, colours, labels, faces and clothes.",
    `What happens: ${o.idea.trim()}`,
    o.photo === null && about ? `The business: ${about}` : "",
    `The picture is ${o.shape === "story" ? "upright, for a phone" : "wide"}, ${RATIO[o.shape]}. Keep everything important away from the edges.`,
    HONEST,
  ].filter(Boolean).join("\n");
}

/** Videos and music from an AI. What was ordered is kept, so that nothing that is paid gets lost when the app is closed. */
export class Shots {
  #ctx: Ctx;
  #llm: Llm;
  #timer: NodeJS.Timeout | null = null;
  #running: Promise<void> | null = null;
  /** Services that give the finished video as the answer to the order. */
  #waiting = new Map<number, Promise<void>>();
  #ordering = 0;
  #composing = false;
  #end = new AbortController();
  #lists = new Map<string, { at: number; models: ShotModel[] }>();
  /** What the service said for exactly such an order. */
  #prices = new Map<string, { at: number; price: number }>();

  constructor(ctx: Ctx, llm: Llm) {
    this.#ctx = ctx;
    this.#llm = llm;
  }

  start(): void {
    // Without a number at the service nobody can ask for them any more.
    run(this.#ctx.db, "UPDATE shots SET state = 'unknown', error = ? WHERE state = 'making' AND job IS NULL", LOST);
    this.#timer = setInterval(() => void this.tick(), EVERY);
  }
  /** Google answers only when a video is finished, which can take minutes. The app does not wait that long before it closes. */
  async stop(grace = 5_000): Promise<void> {
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = null;
    const enough = setTimeout(() => this.#end.abort(), grace);
    await this.idle();
    clearTimeout(enough);
  }
  idle = (): Promise<unknown> => Promise.all([this.#running, ...this.#waiting.values()]);

  #limit = (): number | null => { const l = getSettings(this.#ctx).videoLimit; return l === undefined ? FIRST_LIMIT : l; };
  setLimit(limit: number | null): void {
    saveSettings(this.#ctx, { videoLimit: limit });
    audit(this.#ctx, "user", "videos.limit", { limit });
  }

  #able = (): Connection[] => this.#llm.every().filter((c) => canFilm(c.provider));
  /** The owner's choice, or else the first connection that can do it. */
  #chosen(): { connection: Connection; model: string } | null {
    const saved = getSettings(this.#ctx).shots, able = this.#able();
    const chosen = able.find((c) => c.id === saved?.connectionId), c = chosen ?? able[0];
    return c ? { connection: c, model: chosen ? saved!.model : filmer(c.provider).defaultModel } : null;
  }
  #target = (id: number, model: string): Target => ({ ...this.#llm.target(id), model });

  async #models(id: number, fresh = false): Promise<ShotModel[]> {
    const t = this.#target(id, ""), key = `${id} ${t.baseUrl} ${t.apiKey}`, known = this.#lists.get(key);
    if (known && !fresh && this.#ctx.now() - known.at < LISTS_LAST) return known.models;
    const signal = AbortSignal.timeout(20_000);
    try {
      const models = await filmer(t.provider).models(t, this.#ctx.fetch, signal);
      this.#lists.set(key, { at: this.#ctx.now(), models });
      return models;
    } catch (e) {
      throw filmError(e, t, signal);
    }
  }
  async #ready(): Promise<{ connection: Connection; model: ShotModel; target: Target; models: ShotModel[] }> {
    const c = this.#chosen();
    if (!c) throw new UserError("Videos need an AI from Google Gemini, OpenRouter or Higgsfield. Add one in Settings, AI models.", 409);
    const models = await this.#models(c.connection.id);
    const model = models.find((m) => m.id === c.model) ?? models.find((m) => m.id === filmer(c.connection.provider).defaultModel) ?? models[0];
    if (!model) throw new UserError(`Your account at ${c.connection.label} has no model for videos. Choose another service in Settings, AI models.`, 409);
    return { connection: c.connection, model, target: this.#target(c.connection.id, model.id), models };
  }

  #view = (r: Row): Shot => ({
    id: r.id, state: r.state, model: r.name, idea: r.idea, shape: r.shape, seconds: r.seconds, size: r.size, photo: r.photo, cost: r.cost, error: r.error, at: r.at,
    media: r.media_id !== null && one(this.#ctx.db, "SELECT id FROM media WHERE id = ?", r.media_id) ? r.media_id : null,
  });
  list = (): Shot[] => all<Row>(this.#ctx.db, "SELECT * FROM shots ORDER BY id DESC LIMIT 100").map(this.#view).filter((s) => s.state !== "ready" || s.media !== null);

  async view(): Promise<ShotView> {
    const makers = this.#able().map(({ id, label, provider }): Maker => ({ id, label, provider }));
    const rest = { makers, limit: this.#limit(), spent: this.#llm.spentOn("video"), shots: this.list() };
    if (!makers.length) return { ...rest, setup: null, models: [], problem: null };
    try {
      const { connection: c, model, models } = await this.#ready();
      return { ...rest, setup: { connectionId: c.id, provider: c.provider, label: c.label, model }, models, problem: null };
    } catch (e) {
      if (!(e instanceof LlmError) && !(e instanceof UserError)) throw e;
      return { ...rest, setup: null, models: [], problem: e.message };
    }
  }

  async choose(input: { connectionId: number; model?: string }): Promise<void> {
    const c = this.#able().find((x) => x.id === input.connectionId);
    if (!c) throw new UserError("This AI cannot make videos. Choose Google Gemini, OpenRouter or Higgsfield.");
    const model = input.model ?? filmer(c.provider).defaultModel;
    saveSettings(this.#ctx, { shots: { connectionId: c.id, model } });
    audit(this.#ctx, "user", "videos.setup", { label: model });
  }
  /** Behind the Test button: asks for the models and for one price. No video is made. */
  async test(): Promise<{ model: string; seconds: number; size: string; price: number }> {
    const c = this.#chosen();
    if (c) await this.#models(c.connection.id, true);
    const { model } = await this.#ready();
    const seconds = model.lengths[0]!, size = model.sizes[0]!;
    return { model: model.name, seconds, size, price: await this.price({ shape: model.shapes[0]!, seconds, size, photo: null }) };
  }

  /** Higgsfield has nothing but videos. Its website gives the key as one text to copy: the ID and the secret, with a colon between them. */
  async connect(apiKey: string): Promise<void> {
    const input = { provider: "higgsfield", apiKey, model: filmer("higgsfield").defaultModel, effort: "auto" as const };
    const t: Target = { provider: "higgsfield", baseUrl: this.#house, apiKey: input.apiKey, model: input.model, effort: "auto", capabilities: {} };
    const signal = AbortSignal.timeout(20_000);
    // First it is tried, for free. So a wrong key is never saved.
    await filmer("higgsfield").models(t, this.#ctx.fetch, signal).catch((e) => { throw filmError(e, t, signal); });
    const old = this.#llm.every().find((c) => c.provider === "higgsfield");
    const c = old ? this.#llm.update(old.id, { ...input, baseUrl: this.#house }) : this.#llm.create({ ...input, baseUrl: this.#house });
    await this.choose({ connectionId: c.id });
  }
  /** Tests give it another address. */
  #house = "https://api.higgsfield.ai";
  set house(url: string) { this.#house = url; }

  #fits(m: ShotModel, o: Omit<ShotOrder, "idea">): void {
    if (!m.lengths.includes(o.seconds) || !m.sizes.includes(o.size) || !m.shapes.includes(o.shape)) throw new UserError(`${m.name} does not make such videos. Load the page again and choose the length, the shape and the quality once more.`);
    if (o.photo !== null && !m.photo) throw new UserError(`${m.name} cannot start from a photo. Choose another model in Settings, AI models.`);
  }
  #key = (t: Target, o: Omit<ShotOrder, "idea">) => JSON.stringify([t.provider, t.model, o.shape, o.seconds, o.size, o.photo !== null]);

  /** Dollars. This costs nothing. */
  async price(o: Omit<ShotOrder, "idea">): Promise<number> {
    const { model, target } = await this.#ready();
    this.#fits(model, o);
    const known = this.#prices.get(this.#key(target, o));
    if (known && this.#ctx.now() - known.at < LISTS_LAST) return known.price;
    const signal = AbortSignal.timeout(20_000);
    try {
      const price = await filmer(target.provider).price(target, this.#ctx.fetch, { shape: o.shape, seconds: o.seconds, size: o.size, photo: o.photo !== null }, signal);
      this.#prices.set(this.#key(target, o), { at: this.#ctx.now(), price });
      return price;
    } catch (e) {
      throw filmError(e, target, signal);
    }
  }

  #afford(connection: number, price: number): void {
    const limit = this.#limit(), spent = this.#llm.spentOn("video");
    if (limit !== null && spent + price > limit + 1e-9) {
      throw new UserError(`This video costs about ${showUsd(price)}. You allow ${showUsd(limit)} a month for videos from an AI, and ${showUsd(spent)} is used. You can change that in Settings, AI models, under Videos.`, 409);
    }
    this.#llm.checkLimit(connection, price);
  }

  async #photo(o: ShotOrder): Promise<FilmOrder["photo"]> {
    if (o.photo === null) return null;
    const main = getMedia(this.#ctx, o.photo);
    // The shape that was asked for, if there is one of it already.
    const m = [main, ...main.versions].find((v) => shapeOf(v) === o.shape) ?? main;
    if (!["image/jpeg", "image/png", "image/webp"].includes(m.mime)) throw new UserError("Choose a photo in JPG, PNG or WebP.");
    if (m.size > MAX_PHOTO) throw new UserError("This photo is too large for the AI. Use one under 14 MB.");
    return { mime: m.mime, bytes: await fs.readFile(mediaPath(this.#ctx, m)).catch(() => { throw new UserError(`The file ${m.name} is missing.`, 404); }) };
  }

  /** "agreed" is the price that stood on the button. Nothing is ordered when it costs more by now. */
  async make(o: ShotOrder, agreed: number): Promise<Shot> {
    if (asleep(this.#ctx) || this.#ctx.closed) throw new UserError("The work is done at another place now. Please load this page again.", 409);
    const busy = () => one<{ n: number }>(this.#ctx.db, "SELECT COUNT(*) n FROM shots WHERE state = 'making'")!.n;
    if (this.#ordering + busy() >= AT_ONCE) throw new UserError("Two videos are being made already. Wait until one is ready.", 429);
    this.#ordering++;
    try {
      const { connection, model, target } = await this.#ready();
      this.#fits(model, o);
      const photo = await this.#photo(o);
      const brain = getBrain(this.#ctx);
      const order: FilmOrder = { prompt: shotPrompt(o, [brain.name, brain.summary.slice(0, 400)].filter(Boolean).join(". ")), shape: o.shape, seconds: o.seconds, size: o.size, photo };
      this.#afford(connection.id, agreed);
      const id = run(
        this.#ctx.db, "INSERT INTO shots (state, connection_id, model, name, idea, shape, seconds, size, photo, cost, at) VALUES ('making', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        connection.id, model.id, model.name, o.idea.trim(), o.shape, o.seconds, o.size, o.photo, agreed, this.#ctx.now(),
      ).id;
      let accepted!: () => void, refuse!: (e: unknown) => void;
      const known = new Promise<void>((yes, no) => { accepted = yes; refuse = no; });
      const work = this.#begin(id, connection.id, target, o, order, agreed, accepted, refuse).finally(() => this.#waiting.delete(id));
      this.#waiting.set(id, work);
      // The owner hears at once when something is wrong. The making itself goes on without the browser.
      await known;
      audit(this.#ctx, "user", "video.ordered", { id });
      return this.#view(one<Row>(this.#ctx.db, "SELECT * FROM shots WHERE id = ?", id)!);
    } finally {
      this.#ordering--;
    }
  }

  async #begin(id: number, connection: number, t: Target, o: ShotOrder, order: FilmOrder, agreed: number, accepted: () => void, refuse: (e: unknown) => void): Promise<void> {
    const { db } = this.#ctx, signal = AbortSignal.any([this.#end.signal, AbortSignal.timeout(16 * 60_000)]);
    let used: number | null = null, sent = false, made = false;
    try {
      const begun: Begun = await filmer(t.provider).begin(t, this.#ctx.fetch, order, (price) => {
        this.#prices.set(this.#key(t, o), { at: this.#ctx.now(), price });
        if (price > agreed + 0.004) throw new UserError(`The price has changed to about ${showUsd(price)}. Nothing was ordered. Press the button again if you agree.`, 409);
        this.#afford(connection, price);
        // From here on it counts, also when two businesses order at the same moment.
        used = this.#llm.recordOther(connection, "video", { model: t.model, tokensIn: 0, tokensOut: 0, cost: price });
        run(db, "UPDATE shots SET cost = ?, used = ? WHERE id = ?", price, used, id);
        sent = true;
        // This service answers only when the video is ready.
        if (!filmer(t.provider).look) accepted();
      }, signal);
      if (begun.job !== null) {
        run(db, "UPDATE shots SET job = ?, next_at = ? WHERE id = ?", begun.job, this.#ctx.now() + AGAIN, id);
        return accepted();
      }
      made = true;
      await this.#keep(id, begun);
    } catch (e) {
      if (made) {
        console.error("Video from an AI:", e);
        return void run(db, "UPDATE shots SET state = 'unknown', error = ? WHERE id = ?", `The video was made and paid, but could not be saved. ${e instanceof UserError ? e.message : "The details are in the log of the app."}`, id);
      }
      const known = e instanceof UserError ? e : filmError(e, t, signal);
      // A clear no costs nothing. When the line broke, nobody knows.
      const lost = sent && !(e instanceof UserError) && ["network", "timeout", "server", "aborted"].includes((known as LlmError).kind);
      if (!lost && used !== null) this.#llm.correct(used, { cost: 0 });
      if (!sent || (!lost && filmer(t.provider).look)) run(db, "DELETE FROM shots WHERE id = ?", id);
      else run(db, "UPDATE shots SET state = ?, error = ?, cost = CASE WHEN ? THEN cost ELSE 0 END WHERE id = ?", lost ? "unknown" : "failed", lost ? LOST : known.message, lost ? 1 : 0, id);
      if (!sent || filmer(t.provider).look) refuse(lost ? new UserError(LOST, 502) : known);
    }
  }

  async #keep(id: number, done: { film: ReadableStream<Uint8Array>; cost: number | null; tokensIn: number; tokensOut: number }): Promise<void> {
    const r = one<Row>(this.#ctx.db, "SELECT * FROM shots WHERE id = ?", id)!;
    const item = await addClip(this.#ctx, r.idea.split(/\s+/).slice(0, 6).join(" ").replace(/[.,;:]+$/, ""), done.film as Stream<Uint8Array>, { alt: r.idea.replace(/\s+/g, " ").slice(0, 1000), made: { ai: true, said: "", shot: id } });
    const cost = done.cost ?? r.cost;
    if (r.used !== null) this.#llm.correct(r.used, { cost, tokensIn: done.tokensIn, tokensOut: done.tokensOut });
    run(this.#ctx.db, "UPDATE shots SET state = 'ready', media_id = ?, cost = ?, error = NULL WHERE id = ?", item.id, cost, id);
  }

  tick(): Promise<void> {
    if (this.#running) return this.#running;
    if (asleep(this.#ctx) || this.#ctx.closed) return Promise.resolve();
    const due = all<Row>(this.#ctx.db, "SELECT * FROM shots WHERE state = 'making' AND job IS NOT NULL AND next_at <= ?", this.#ctx.now());
    if (!due.length) return Promise.resolve();
    this.#running = Promise.all(due.map((r) => this.#look(r))).then(() => undefined, (e) => console.error("Video from an AI:", e)).finally(() => (this.#running = null));
    return this.#running;
  }

  async #look(r: Row): Promise<void> {
    const { db } = this.#ctx, now = this.#ctx.now();
    const end = (state: ShotState, error: string) => run(db, "UPDATE shots SET state = ?, error = ?, cost = CASE ? WHEN 'failed' THEN 0 ELSE cost END WHERE id = ?", state, error, state, r.id);
    if (!this.#llm.every().some((c) => c.id === r.connection_id)) return void end("unknown", "The AI that made this video was removed from the app, so it could not be fetched.");
    const t = this.#target(r.connection_id, r.model), signal = AbortSignal.any([this.#end.signal, AbortSignal.timeout(5 * 60_000)]);
    try {
      const l = await filmer(t.provider).look!(t, this.#ctx.fetch, r.job!, signal);
      if (l.state === "done") return await this.#keep(r.id, l);
      if (l.state === "failed") {
        if (r.used !== null) this.#llm.correct(r.used, { cost: 0 });
        return void end("failed", refused(l));
      }
    } catch (e) {
      const why = e instanceof UserError ? e.message : filmError(e, t, signal).message;
      // The video may be ready there. So it is tried for a day, and the owner sees what stands in the way.
      run(db, "UPDATE shots SET error = ? WHERE id = ?", why, r.id);
    }
    if (now - r.at > GIVE_UP) return void end("unknown", `The video did not arrive within a day. ${LOST}`);
    run(db, "UPDATE shots SET next_at = ? WHERE id = ?", now + (now - r.at > 1_800_000 ? 4 : 1) * AGAIN, r.id);
  }

  /** The finished film goes too, if there is one. */
  async remove(id: number): Promise<void> {
    const r = one<Row>(this.#ctx.db, "SELECT * FROM shots WHERE id = ?", id);
    if (!r) throw new UserError("This video no longer exists.", 404);
    if (r.state === "making") throw new UserError("This video is still being made. It is ordered and paid, so wait until it is ready.", 409);
    if (r.media_id !== null && one(this.#ctx.db, "SELECT id FROM media WHERE id = ?", r.media_id)) await removeMedia(this.#ctx, r.media_id);
    run(this.#ctx.db, "DELETE FROM shots WHERE id = ?", id);
    audit(this.#ctx, "user", "video.deleted", { id });
  }

  // Music
  #composers = (): Connection[] => this.#llm.list().filter((c) => canCompose(c.provider));
  tunes(): TuneView {
    const list = this.#composers(), saved = getSettings(this.#ctx).tunes;
    const c = list.find((x) => x.id === saved?.connectionId) ?? list[0];
    return {
      makers: list.map(({ id, label, provider }) => ({ id, label, provider })), models: TUNES,
      setup: c ? { connectionId: c.id, label: c.label, model: TUNES.find((m) => m.id === saved?.model) ?? TUNES[0]! } : null,
    };
  }
  chooseTunes(input: { connectionId: number; model: string }): TuneView {
    if (!this.#composers().some((c) => c.id === input.connectionId) || !TUNES.some((m) => m.id === input.model)) throw new UserError("This AI cannot make music. Choose Google Gemini.");
    saveSettings(this.#ctx, { tunes: input });
    return this.tunes();
  }
  async compose(input: { mood: string; seconds: number }): Promise<Tune> {
    const { setup } = this.tunes();
    if (!setup) throw new UserError("Music needs an AI from Google Gemini. Add one in Settings, AI models.", 409);
    if (this.#composing) throw new UserError("Music is being made already. Wait until it is ready.", 429);
    this.#llm.checkLimit(setup.connectionId, setup.model.price);
    this.#composing = true;
    try {
      const mood = input.mood.trim();
      const bytes = await compose(this.#target(setup.connectionId, setup.model.id), [
        `Create a ${Math.round(input.seconds / 60)}-minute piece of background music for a short video of a business.`, `Mood and style: ${mood}`,
        "It lies under a speaking voice, so keep it even, without sudden loud parts. Do not imitate a known artist or song. Instrumental only.",
      ].join("\n"), AbortSignal.timeout(COMPOSES));
      this.#llm.recordOther(setup.connectionId, "music", { model: setup.model.id, tokensIn: 0, tokensOut: 0, cost: setup.model.price });
      const track = await addMusic(this.#ctx, `AI ${mood.slice(0, 60)}`, mp3Seconds(bytes) ?? input.seconds, bytes);
      audit(this.#ctx, "user", "music.made", { id: track.id });
      return { track, cost: setup.model.price };
    } finally {
      this.#composing = false;
    }
  }

  chooseVoice(voice: string): void {
    saveSettings(this.#ctx, { voice });
    audit(this.#ctx, "user", "voice.setup", { voice });
  }
}
