import type { Context, Hono } from "hono";
import { z } from "zod";
import { ANSWER_DAYS, ANSWER_POSTS, type AnswersView, type AnswerView } from "../shared/answers.ts";
import { takeOver } from "../shared/options.ts";
import { utcToLocal } from "../shared/time.ts";
import type { TargetInput } from "../shared/types.ts";
import { listAccounts } from "./accounts.ts";
import { describeBrain, getBrain } from "./brain.ts";
import { audit, type Ctx, getSettings, UserError } from "./context.ts";
import { all, run, transaction } from "./db.ts";
import type { Events } from "./events.ts";
import { LlmError } from "./llm/errors.ts";
import type { Llm } from "./llm/service.ts";
import { findNetwork } from "./networks.ts";
import { inOwnWords, words } from "./own-words.ts";
import { honest, places, spread } from "./plan.ts";
import { createPost, getPosts, type PostInput } from "./posts.ts";
import { fence, writePost } from "./write.ts";

const MOST = 20;
const NEEDS = { ai: "Add an AI model first, in Settings.", business: "Describe your business first, so that the posts say the right things.", channel: "Connect a channel first, so that the app knows where the posts can go." } as const;
const CLOSED = "The app was closed before the posts were ready. Start again when you like.";

const answer = z.object({
  title: z.string().describe("The name of this campaign for the owner, two to six words. Without a competitor"),
  posts: z.array(z.object({
    title: z.string().describe("What the post is about, for the owner, in a few words"),
    why: z.string().describe("One sentence for the owner: what this post adds to the others"),
    brief: z.string().describe("The order for the writer, who sees only this and the business profile: the topic, the point of view, facts from the profile to use, form and call to action"),
    channels: z.array(z.string()).describe("Ids of the channels that suit it"),
    when: z.string().describe("Local time, like 2027-01-15T10:00"),
    picture: z.string().describe("What a fitting picture shows, something that the business really has. Empty if it needs none"),
  })),
  letter: z.object({ subject: z.string().describe("At most 60 letters"), text: z.string().describe("100 to 180 words, short paragraphs, one clear call to action. No footer, no way to unsubscribe: the app adds both") }).nullable().describe("The email, or null if none is wanted"),
});

interface Content { posts: { id: number; why: string; picture: string }[]; letter: { subject: string; text: string; postId: number | null } | null; note: string | null }
interface Row { id: number; event_id: number | null; at: number; title: string; content: string; cost: number | null; event: string | null; competitor: string | null }
export interface AnswerOrder { posts: number; days: number; letter: boolean }

/** Makes several posts and a letter from one event. It has no way to approve, publish or send them. */
export class Answers {
  #ctx: Ctx;
  #llm: Llm;
  #events: Events;
  #work: { stop: AbortController; event: number; title: string; stage: string; done: Promise<void> } | null = null;
  #problem: string | null = null;

  constructor(ctx: Ctx, llm: Llm, events: Events) {
    this.#ctx = ctx;
    this.#llm = llm;
    this.#events = events;
  }

  idle = (): Promise<unknown> => Promise.resolve(this.#work?.done);
  stop(): Promise<unknown> {
    this.cancel();
    return this.idle();
  }
  cancel(): void {
    this.#work?.stop.abort();
  }
  busy = (): string | null => (this.#work ? "Writing an answer to a competitor" : null);

  /** The channel that sends letters to a list. Without recipients it can only send to contacts, through a tool. */
  #mail = () => listAccounts(this.#ctx).find((a) => a.network === "email" && a.status === "ok" && !a.label.endsWith("for contacts and email tools"));
  #spots = () => places(this.#ctx).filter((s) => s.target.network !== "email");
  #needs(): AnswersView["needs"] {
    const { name, summary } = getBrain(this.#ctx);
    return [!this.#llm.list().length && "ai", !name.trim() && !summary.trim() && "business", !this.#spots().length && "channel"].filter((n): n is AnswersView["needs"][number] => n !== false);
  }

  view(): AnswersView {
    const rows = all<Row>(this.#ctx.db, "SELECT a.*, e.title AS event, c.name AS competitor FROM competitor_answers a LEFT JOIN competitor_events e ON e.id = a.event_id LEFT JOIN competitors c ON c.id = e.competitor_id ORDER BY a.id DESC LIMIT ?", MOST);
    const posts = new Map(getPosts(this.#ctx, rows.flatMap((r) => { const c = JSON.parse(r.content) as Content; return [...c.posts.map((p) => p.id), ...(c.letter?.postId ? [c.letter.postId] : [])]; })).map((p) => [p.id, p]));
    return {
      list: rows.map((r): AnswerView => {
        const c = JSON.parse(r.content) as Content;
        return {
          id: r.id, at: r.at, title: r.title, event: r.event_id === null ? null : { id: r.event_id, title: r.event!, competitor: r.competitor! },
          posts: c.posts.flatMap((p) => {
            const post = posts.get(p.id);
            return !post ? [] : { id: p.id, title: post.title || post.text.slice(0, 80), status: post.status, at: post.scheduledAt, channels: [...new Set(post.targets.map((t) => findNetwork(this.#ctx, t.network)?.name ?? t.network))], why: p.why, picture: post.media.length ? "" : p.picture };
          }).sort((a, b) => (a.at ?? Infinity) - (b.at ?? Infinity)),
          letter: c.letter && { ...c.letter, postId: c.letter.postId !== null && posts.has(c.letter.postId) ? c.letter.postId : null }, cost: r.cost, note: c.note,
        };
      }),
      working: this.#work && { event: this.#work.event, title: this.#work.title, stage: this.#work.stage }, problem: this.#problem, needs: this.#needs(), mail: this.#mail() !== undefined,
    };
  }

  remove(id: number): void {
    if (!run(this.#ctx.db, "DELETE FROM competitor_answers WHERE id = ?", id).changes) throw new UserError("This is no longer on the list.", 404);
  }

  /** The screen does not wait for it. */
  make(event: number, order: AnswerOrder): Promise<void> {
    if (this.#work) throw new UserError("Another answer is being written. Wait until it is ready.", 409);
    const missing = this.#needs()[0];
    if (missing) throw new UserError(NEEDS[missing], 409);
    const e = this.#events.one(event), paid: (number | null)[] = [];
    this.#problem = null;
    const work = { stop: new AbortController(), event, title: e.title, stage: "Looking for your angle", done: Promise.resolve() };
    this.#work = work;
    work.done = this.#write(work, e.competitor, order, paid)
      .then(() => audit(this.#ctx, "user", "competitors.answered"))
      .catch((x: unknown) => {
        if (work.stop.signal.aborted) return void (this.#problem = this.#ctx.closed ? CLOSED : null);
        const known = x instanceof LlmError || x instanceof UserError;
        if (!known) console.error("Answer:", x);
        this.#problem = known ? x.message : "Something went wrong inside the app.";
      })
      .finally(() => (this.#work = null));
    return work.done;
  }

  async #write(work: { stop: AbortController; stage: string }, competitor: string, order: AnswerOrder, paid: (number | null)[]): Promise<void> {
    const ctx = this.#ctx, { signal } = work.stop, event = this.#work!.event;
    const onCost = (dollars: number | null) => void paid.push(dollars);
    // From here on nobody sees what the competitor wrote, only the own angle.
    const angle = await this.#events.order(event, signal);
    signal.throwIfAborted();
    const { timezone } = getSettings(ctx), now = ctx.now(), profile = describeBrain(getBrain(ctx)), spots = this.#spots(), mail = order.letter ? this.#mail() : undefined;
    const theirs = this.#events.words(event), own = (text: string) => inOwnWords(honest(text, profile), theirs, [competitor], profile);
    work.stage = "Choosing the posts";
    const plan = await this.#llm.json("writing", answer, {
      system: [
        "You plan a small campaign for the business described below. Its owner may not know marketing terms, so explain plainly.",
        [
          `Make exactly ${order.posts} posts from the order. Together they tell one story, and each stands alone: for example first what customers should know, then how the business does it, then an invitation. No two say the same.`,
          "Do not name or hint at any other business, do not compare, and do not say that somebody else did something.",
          "Use only facts from the business profile. Invent no offers, prices, discounts, dates, customers, results or promises.",
          `Times: different days within the next ${order.days} days, spread evenly, when the customers are awake.`,
          "Channels: choose for each post those that suit it. A channel that needs a picture needs a picture idea.",
          "Pictures: one clear subject that the business really has. No famous people, no brands of others, no prices.",
          order.letter ? "letter: an email to customers who agreed to receive one, about the same topic. It begins with what the reader gets out of it." : "letter: null.",
          "Language: the first language in the business profile, else English.",
        ].join("\n"),
        `<business_profile>\n${profile}\n</business_profile>`,
      ].join("\n\n"),
      turns: [{ role: "user", text: `It is ${new Intl.DateTimeFormat("en", { weekday: "long", timeZone: timezone }).format(now)} ${utcToLocal(now, timezone)}, time zone ${timezone}.\n\n${fence("order", JSON.stringify({ topic: angle.topic, brief: angle.brief, channels: spots.map((s) => ({ id: s.id, name: s.name, ...s.about })) }, null, 1))}` }],
      signal, onCost,
    });
    const ideas = plan.posts.map((p) => ({ ...p, brief: own(p.brief).slice(0, 2_000) })).filter((p) => words(p.brief).length >= 3).slice(0, order.posts);
    if (!ideas.length) throw new UserError("The AI came too close to the words of your competitor, so the app did not use its ideas. Try again.", 502);
    const planned = all<{ at: number }>(ctx.db, "SELECT scheduled_at at FROM posts WHERE status = 'approved' AND scheduled_at > ?", now).map((p) => p.at);
    const times = spread(ideas.map((i) => i.when), now, timezone, planned, order.days + 1);
    const title = own(plan.title).trim().slice(0, 80) || angle.topic.slice(0, 80);
    let ready = 0;
    work.stage = `Writing the posts, 0 of ${ideas.length} ready`;
    const drafts = await Promise.allSettled(ideas.map(async (i, n) => {
      const picture = i.picture.trim(), fits = spots.filter((s) => picture || !s.about.needs_a_picture), chosen = fits.filter((s) => i.channels.includes(s.id)).slice(0, 3);
      const targets: TargetInput[] = (chosen.length ? chosen : (fits.length ? fits : spots).slice(0, 1)).map((s) => s.target);
      const draft = await writePost(ctx, this.#llm, { brief: i.brief, targets, hasMedia: !!picture, onCost }, signal);
      work.stage = `Writing the posts, ${++ready} of ${ideas.length} ready`;
      return { why: honest(i.why, profile).slice(0, 400), picture: picture.slice(0, 300), post: { title: draft.title || i.title, campaign: title, text: draft.text, mediaIds: [], targets: takeOver(targets, draft.versions), scheduledLocal: times[n]! } };
    }));
    signal.throwIfAborted();
    const failed = drafts.flatMap((d) => (d.status === "rejected" ? [d.reason as unknown] : [])), good = drafts.flatMap((d) => (d.status === "fulfilled" ? [d.value] : []));
    if (!good.length) throw failed[0];
    // Line by line, because the check would make one long line of it.
    const text = plan.letter && order.letter ? plan.letter.text.split("\n").map((l) => (l.trim() ? own(l) : "")).join("\n").replace(/\n{3,}/g, "\n\n").trim() : "";
    const letter = words(text).length >= 15 ? { subject: own(plan.letter!.subject).trim().slice(0, 200) || title, text } : null;
    /** A channel can be disconnected at the last moment. The other posts are still worth something. */
    const create = (input: PostInput): number | null => { try { return createPost(ctx, input, "agent", true).id; } catch (e) { failed.push(e); return null; } };
    const posts = good.flatMap((g) => { const id = create(g.post); return id === null ? [] : [{ id, why: g.why, picture: g.picture }]; });
    if (!posts.length) throw failed.at(-1);
    const postId = letter && mail ? create({ title: letter.subject, campaign: title, text: letter.text, mediaIds: [], targets: [{ network: "email", accountId: mail.id }], scheduledLocal: good[0]!.post.scheduledLocal }) : null;
    const missing = ideas.length - posts.length, known = failed[0] instanceof LlmError || failed[0] instanceof UserError;
    const content: Content = { posts, letter: letter && { ...letter, postId }, note: missing ? `${missing === 1 ? "One post is" : `${missing} posts are`} missing. ${known ? (failed[0] as Error).message : "Something went wrong inside the app."}` : null };
    transaction(ctx.db, () => {
      run(ctx.db, "INSERT INTO competitor_answers (event_id, at, title, content, cost) VALUES (?, ?, ?, ?, ?)", event, now, title, JSON.stringify(content), paid.reduce<number | null>((sum, c) => (sum === null || c === null ? null : sum + c), 0));
      this.#events.mark(event, "used");
    });
    for (const e of failed) if (!(e instanceof LlmError) && !(e instanceof UserError)) console.error("Answer:", e);
  }
}

export function answerRoutes(app: Hono<any>, answers: Answers, read: <T extends z.ZodType>(c: Context, schema: T) => Promise<z.infer<T>>, param: (c: Context) => number): void {
  const view = (c: Context) => c.json(answers.view());
  app.get("/api/competitors/answers", view);
  app.post("/api/competitors/answers", async (c) => {
    const { event, ...order } = await read(c, z.object({ event: z.number().int(), posts: z.union(ANSWER_POSTS.map((n) => z.literal(n))), days: z.union(ANSWER_DAYS.map((n) => z.literal(n))), letter: z.boolean() }));
    void answers.make(event, order);
    return view(c);
  });
  app.post("/api/competitors/answers/stop", async (c) => {
    answers.cancel();
    await answers.idle();
    return view(c);
  });
  app.delete("/api/competitors/answers/:id", (c) => {
    answers.remove(param(c));
    return view(c);
  });
}
