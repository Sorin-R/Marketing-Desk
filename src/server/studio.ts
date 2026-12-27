import fs from "node:fs/promises";
import { z } from "zod";
import { describePicture, type Look, type Quality, type Shape, shape, shapeOf, SHOWS } from "../shared/pictures.ts";
import type { Brain, Connection, Picture, PictureEvent, PictureModel, PictureSetup, Upload } from "../shared/types.ts";
import { describeBrain, getBrain } from "./brain.ts";
import { audit, type Ctx, getSettings, saveSettings, UserError } from "./context.ts";
import { LlmError } from "./llm/errors.ts";
import { canPaint, costOf, paint, painter, type PictureFile } from "./llm/pictures.ts";
import type { Llm } from "./llm/service.ts";
import { addMedia, copyMedia, getMedia, isSettled, madePictures, mediaPath, type MediaRow, mediaView, postsWith, removeMedia, uploads } from "./media.ts";
import { fence } from "./write.ts";

export interface PictureInput {
  /** What to show. With `change` it says what should be different. */
  idea: string;
  /** Exact words to write in the picture. */
  words: string;
  /** What can be seen in it, for people who cannot see it. Without it, the idea has to do. */
  shows?: string;
  look: Look;
  /** Use the brand colours from the business profile. */
  brand: boolean;
  /** The first one is made first, the others from it. */
  shapes: Shape[];
  quality?: Quality;
  /** Photos of the owner that the picture is built from. */
  sources: number[];
  /** The picture to change. A new one is made and the old one stays. */
  change?: number | null;
}

const LOOK: Record<Look, string> = {
  auto: "Choose the look that suits this business and this message best.",
  photo: "A natural photograph with real light and real materials. No stock photo clichés.",
  illustration: "A modern drawing with clean shapes.",
  poster: "A bold graphic poster: one strong subject, large shapes, strong contrast.",
  minimal: "Simple and calm: one subject, much empty space, few colours.",
  "3d": "A friendly 3D scene with soft light.",
};
const ROOM: Record<Shape, string> = {
  square: "a square picture", portrait: "a portrait picture, 4 wide and 5 high", tall: "a tall picture, 2 wide and 3 high",
  story: "a picture that fills a phone screen, 9 wide and 16 high. Buttons and names cover its edges, so keep the top sixth, the bottom fifth and the right edge free of words and of anything important",
  wide: "a wide picture, 16 wide and 9 high",
};
const HONEST = "Keep it honest: no prices, discounts, awards, ratings, certificates or claims that are not asked for. No logos or products of other companies. No famous people.";
const TRUE_TO_LIFE = "The attached pictures belong to the business. Show its product, place or logo as it really is: same form, colours, labels and writing. Do not change the face, body or age of any person in them.";

/** The whole order for the picture service. Plain sentences work best with today's models. */
export function pictureOrder(input: PictureInput, brain: Brain): string {
  const words = input.words.trim();
  const colours = input.brand && brain.colors.length ? `Use the colours of the brand where they look natural, such as surfaces, clothes, light or background: ${brain.colors.join(", ")}.` : "";
  const text = words
    ? `Write exactly these words in the picture, once, large and easy to read, spelled exactly like this: “${words}”. No other words, letters or numbers.`
    : "No words, letters, numbers or logos in the picture, except those that are part of a real product in an attached picture.";
  if (input.change != null) {
    return [`Change the first attached picture: ${input.idea.trim()}`, "Keep everything else as it is: subject, style, colours, light and composition.", words && text, colours, input.sources.length ? TRUE_TO_LIFE : "", `Make it ${ROOM[input.shapes[0]!]}.`, HONEST].filter(Boolean).join("\n");
  }
  return [
    "Make one finished picture for a post of a business on social media.",
    `What it shows: ${input.idea.trim()}`,
    `Look: ${LOOK[input.look]}`,
    brain.name || brain.summary ? `The business: ${[brain.name, brain.summary.slice(0, 400)].filter(Boolean).join(". ")}` : "",
    colours, text, input.sources.length ? TRUE_TO_LIFE : "",
    `Make it ${ROOM[input.shapes[0]!]}. Keep everything important away from the edges.`,
    HONEST,
  ].filter(Boolean).join("\n");
}

const versionOrder = (s: Shape) =>
  `Make the attached picture again as ${ROOM[s]}. It must be recognised as the same picture: same subject, people, products, words, colours, light and style. Continue the scene or move its parts to fill the new shape. Do not stretch anything, cut anything important off, or add new words.`;

interface Made { idea: string; words: string; look: Look; cost: number; model: string }
const AT_ONCE = 3;
const MAX_SOURCE = 20_000_000;

/** Makes pictures, keeps them, and counts what they cost. */
export class Studio {
  #ctx: Ctx;
  #llm: Llm;
  #making = 0;

  constructor(ctx: Ctx, llm: Llm) {
    this.#ctx = ctx;
    this.#llm = llm;
    ctx.studio = this;
  }

  get making(): number {
    return this.#making;
  }

  /** Connections whose provider makes pictures. */
  connections(): Connection[] {
    return this.#llm.list().filter((c) => canPaint(c.provider));
  }

  /** The owner's choice, or else the first connection that can do it. null when there is none. */
  setup(): PictureSetup | null {
    const saved = getSettings(this.#ctx).pictures;
    const list = this.connections();
    const chosen = list.find((c) => c.id === saved?.connectionId);
    const c = chosen ?? list.find((x) => x.lastTest?.ok) ?? list[0];
    if (!c) return null;
    const p = painter(c.provider);
    const model = p.about(chosen ? saved!.model : p.defaultModel);
    const wanted = chosen ? saved!.quality : "good";
    return { connectionId: c.id, label: c.label, model: model.id, qualities: model.qualities, quality: model.qualities.some((q) => q.id === wanted) ? wanted : "good" };
  }

  #ready(): PictureSetup {
    const s = this.setup();
    if (!s) throw new UserError("Pictures need an AI from OpenAI or Google Gemini. Add one in Settings, AI models.", 409);
    return s;
  }

  choose(input: { connectionId: number; model: string; quality: Quality }): PictureSetup {
    if (!this.connections().some((c) => c.id === input.connectionId)) throw new UserError("This AI cannot make pictures. Choose OpenAI or Google Gemini.");
    if (!input.model.trim()) throw new UserError("Choose a model.");
    saveSettings(this.#ctx, { pictures: { ...input, model: input.model.trim() } });
    audit(this.#ctx, "user", "pictures.setup", { label: input.model });
    return this.#ready();
  }

  async models(connectionId: number): Promise<PictureModel[]> {
    if (!this.connections().some((c) => c.id === connectionId)) throw new UserError("This AI cannot make pictures.");
    const t = this.#llm.target(connectionId);
    return painter(t.provider).models(t, AbortSignal.timeout(20_000));
  }

  #afford(s: PictureSetup, quality: Quality, pictures: number): void {
    this.#llm.checkLimit(s.connectionId, pictures * costOf({ id: s.model, note: "", qualities: s.qualities }, quality));
  }

  async #paint(s: PictureSetup, quality: Quality, prompt: string, of: Shape, sources: PictureFile[], signal?: AbortSignal) {
    this.#afford(s, quality, 1);
    const r = await paint({ ...this.#llm.target(s.connectionId), model: s.model }, { prompt, shape: of, quality, sources, signal: AbortSignal.any([AbortSignal.timeout(290_000), ...(signal ? [signal] : [])]) });
    this.#llm.recordOther(s.connectionId, "picture", r);
    return r;
  }

  /** Behind the Test button: one small, simple picture that is shown and not kept. */
  async test(): Promise<{ picture: string; seconds: number; cost: number }> {
    const s = this.#ready();
    const started = performance.now();
    const quality = s.qualities[0]!.id;
    const r = await this.#paint(s, quality, "A simple drawing of a red apple on a white table. No words.", "square", []);
    return { picture: `data:image/jpeg;base64,${Buffer.from(r.bytes).toString("base64")}`, seconds: (performance.now() - started) / 1000, cost: r.cost };
  }

  /** Reads what a post says and proposes what its picture could show. */
  async idea(post: { title: string; text: string }, signal?: AbortSignal): Promise<{ idea: string; words: string; shows: string }> {
    return this.#llm.json("writing", z.object({ idea: z.string(), words: z.string(), shows: z.string().describe(SHOWS) }), {
      system: [
        "You are the designer of the business described below. For the post you get, propose one picture that makes people stop and look, and that shows what the post is about.",
        "idea: two or three plain sentences for the owner to read and change: the subject, the place, the light and the mood. Be concrete. One clear subject. Do not describe a collage, a screen or a text layout.",
        "words: at most five words to write in the picture, in the language of the post, or empty. Most pictures are better without words. Never put a price, a date or a discount here unless the post states it.",
        "No famous people, and no brands of others. Do not invent products that the business does not have.",
        "Write the idea in the language of the post.",
        `<business_profile>\n${describeBrain(getBrain(this.#ctx))}\n</business_profile>`,
      ].join("\n\n"),
      turns: [{ role: "user", text: fence("post", `${post.title}\n${post.text.slice(0, 6000)}`) }],
      signal,
    });
  }

  async #file(m: MediaRow): Promise<PictureFile> {
    if (!["image/jpeg", "image/png", "image/webp"].includes(m.mime)) throw new UserError(`The AI cannot start from ${m.name}. Use a JPG, PNG or WebP picture.`);
    if (m.size > MAX_SOURCE) throw new UserError(`${m.name} is too large for the AI. Use a picture under 20 MB.`);
    return { name: m.name, mime: m.mime, bytes: await fs.readFile(mediaPath(this.#ctx, m)).catch(() => { throw new UserError(`The file ${m.name} is missing.`, 404); }) };
  }

  view(m: MediaRow): Picture {
    const made = m.made ? (JSON.parse(m.made) as Made) : null;
    const costs = [m, ...m.versions].map((x) => (x.made ? (JSON.parse(x.made) as Made).cost : 0));
    return { ...mediaView(m), idea: made?.idea ?? "", words: made?.words ?? "", look: made?.look ?? "auto", cost: costs.reduce((a, b) => a + b, 0), createdAt: m.created_at, posts: postsWith(this.#ctx, m.id) };
  }
  get(id: number): Picture {
    return this.view(getMedia(this.#ctx, id));
  }
  list(): Picture[] {
    return madePictures(this.#ctx, 200).map((m) => this.view(m));
  }
  /** The owner's own photos. */
  photos = (): Upload[] => uploads(this.#ctx, "image", 200);

  async remove(id: number): Promise<void> {
    if (!getMedia(this.#ctx, id).ai) throw new UserError("This picture was not made here.", 404);
    await removeMedia(this.#ctx, id);
    audit(this.#ctx, "user", "picture.deleted", { id });
  }

  /** Only so many at once, so that a double click or an eager model does not run up a bill. */
  async #work<T>(job: () => Promise<T>): Promise<T> {
    if (this.#making >= AT_ONCE) throw new UserError("Three pictures are being made already. Wait until one is ready.", 429);
    this.#making++;
    try {
      return await job();
    } finally {
      this.#making--;
    }
  }

  /**
   * Makes a picture and saves it as soon as it exists. Every shape after the first is made from the first,
   * so that they look alike. A shape that fails does not take the others with it.
   */
  async make(input: PictureInput, actor: "user" | "agent", emit: (e: PictureEvent) => void = () => undefined, signal?: AbortSignal): Promise<{ picture: Picture; problem: string | null }> {
    const s = this.#ready();
    const quality = s.qualities.some((q) => q.id === input.quality) ? input.quality! : s.quality;
    const shapes = [...new Set(input.shapes)];
    const first = shapes[0] ?? "square";
    this.#afford(s, quality, shapes.length);
    return this.#work(async () => {
      const old = input.change != null ? getMedia(this.#ctx, input.change) : null;
      const files = [...(old ? [old] : []), ...input.sources.map((id) => getMedia(this.#ctx, id))];
      const sources = await Promise.all(files.map((m) => this.#file(m)));
      const r = await this.#paint(s, quality, pictureOrder({ ...input, shapes: [first] }, getBrain(this.#ctx)), first, sources, signal);
      const before = old?.made ? (JSON.parse(old.made) as Made) : null;
      const words = input.words.trim() || before?.words || "";
      // A change is a short note such as “make it brighter”, so the description of the old picture stays.
      const idea = old ? [before?.idea || old.alt, input.idea.trim()].filter(Boolean).join("\n") : input.idea.trim();
      const alt = input.shows?.trim() || !old?.alt ? describePicture(input.idea, words, input.shows) : old.alt;
      const item = await addMedia(this.#ctx, `${describePicture(before?.idea ?? input.idea, "", old ? "" : input.shows).split(/\s+/).slice(0, 6).join(" ").replace(/[.,;:]+$/, "")} ${first}`, r.bytes, { alt, made: { idea, words, look: old ? (before?.look ?? "auto") : input.look, cost: r.cost, model: r.model } satisfies Made });
      audit(this.#ctx, actor, "picture.made", { id: item.id });
      emit({ type: "picture", picture: this.get(item.id) });
      const problem = await this.#versions(s, quality, item.id, shapes.slice(1), emit, signal);
      return { picture: this.get(item.id), problem };
    });
  }

  /** Adds shapes to a picture that exists already, also to a photo of the owner. The answer can be a copy: see isSettled. */
  async extend(id: number, shapes: Shape[], actor: "user" | "agent", quality?: Quality, emit: (e: PictureEvent) => void = () => undefined, signal?: AbortSignal): Promise<{ picture: Picture; problem: string | null }> {
    const s = this.#ready();
    const m = getMedia(this.#ctx, id);
    const have = [m, ...m.versions].map(shapeOf);
    const missing = [...new Set(shapes)].filter((x) => !have.includes(x));
    if (!missing.length) throw new UserError("This picture already has these shapes.");
    const level = s.qualities.some((q) => q.id === quality) ? quality! : s.quality;
    this.#afford(s, level, missing.length);
    return this.#work(async () => {
      const target = isSettled(this.#ctx, id) ? await copyMedia(this.#ctx, id) : id;
      const problem = await this.#versions(s, level, target, missing, emit, signal);
      audit(this.#ctx, actor, "picture.made", { id: target });
      return { picture: this.get(target), problem };
    });
  }

  async #versions(s: PictureSetup, quality: Quality, id: number, shapes: Shape[], emit: (e: PictureEvent) => void, signal?: AbortSignal): Promise<string | null> {
    if (!shapes.length) return null;
    const m = getMedia(this.#ctx, id);
    const source = await this.#file(m);
    const { idea, words, look } = m.made ? (JSON.parse(m.made) as Made) : { idea: "", words: "", look: "auto" as Look };
    let problem: string | null = null;
    await Promise.all(shapes.map(async (x) => {
      try {
        const r = await this.#paint(s, quality, versionOrder(x), x, [source], signal);
        const base = m.name.replace(/\.\w+$/, "").replace(/ (square|portrait|tall|story|wide)$/, "");
        await addMedia(this.#ctx, `${base} ${x}`, r.bytes, { alt: getMedia(this.#ctx, id).alt, versionOf: id, made: { idea, words, look, cost: r.cost, model: r.model } satisfies Made });
        emit({ type: "picture", picture: this.get(id) });
      } catch (e) {
        if (!(e instanceof LlmError) && !(e instanceof UserError)) console.error("Picture:", e);
        problem = `The shape “${shape(x).name}” could not be made. ${e instanceof LlmError || e instanceof UserError ? e.message : "Something went wrong inside the app."}`;
        emit({ type: "error", text: problem });
      }
    }));
    return problem;
  }
}
