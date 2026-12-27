import type { Hono } from "hono";
import type { Context } from "hono";
import { z } from "zod";
import { textProblems } from "../shared/limits.ts";
import type { Post } from "../shared/types.ts";
import { connectorCtx, freshCredentials, getAccount } from "./accounts.ts";
import { connector } from "./connectors/index.ts";
import { type Changed, type Connector, type ConnectorCtx, type OnlinePost, PublishError } from "./connectors/types.ts";
import { audit, type Ctx, UserError } from "./context.ts";
import { run, transaction } from "./db.ts";
import { markedText } from "./marks.ts";
import { findNetwork } from "./networks.ts";
import { contentOf, getPost, type PostRow, postRow, settledOf, type TargetRow, targetRows } from "./posts.ts";
import { waysOf } from "./ways.ts";

export interface TextChange {
  target: number;
  title?: string;
  text: string;
}

/**
 * Changes and deletes posts that are online. Only the owner starts this, for the channels they chose.
 * There is deliberately no tool for the AI. Both can be tried again safely: a network that has done it
 * already says so.
 */
export class Online {
  #ctx: Ctx;
  #busy = new Map<number, Promise<void>>();

  constructor(ctx: Ctx) {
    this.#ctx = ctx;
  }

  idle = (): Promise<unknown> => Promise.all(this.#busy.values());
  stop = this.idle;

  /** Deletes the post in the chosen channels. byHand: the owner did it there, and the app only notes it. */
  async remove(id: number, targets: number[], byHand: boolean): Promise<Post> {
    const { post, rows } = this.#find(id, targets);
    await this.#each(rows, "remove", async (t) => {
      if (!byHand) await this.#ask(post, t, "remove", (c, cx, now) => c.remove!(cx, now));
      this.#save(post, () => {
        run(this.#ctx.db, "UPDATE post_targets SET status = 'removed', removed_at = ?, error = NULL WHERE id = ?", this.#ctx.now(), t.id);
        audit(this.#ctx, "user", byHand ? "channel.removed_by_hand" : "channel.removed", { id: t.id, network: t.network });
      });
    });
    return getPost(this.#ctx, id);
  }

  /** Puts a new text into the chosen channels. What cannot work anywhere is refused before the first one changes. */
  async edit(id: number, changes: TextChange[], byHand: boolean): Promise<Post> {
    const { post, rows } = this.#find(id, changes.map((c) => c.target));
    const next = new Map(rows.map((t) => {
      const { title, text } = changes.find((c) => c.target === t.id)!;
      return [t.id, { title: (title ?? contentOf(post, t).title).trim(), text }];
    }));
    const problems = rows.flatMap((t) => {
      const name = this.#name(t);
      const { title, text } = next.get(t.id)!;
      if (!text.trim()) return [`${name}: the text is empty.`];
      const account = byHand || t.account_id === null ? null : getAccount(this.#ctx, t.account_id);
      return account ? textProblems(name, account.limits, { title, text }, contentOf(post, t).mediaIds.length) : [];
    });
    if (problems.length) throw new UserError(problems.join(" "));
    await this.#each(rows, "edit", async (t) => {
      const { title, text } = next.get(t.id)!;
      const old = contentOf(post, t);
      const changed = old.text !== text || old.title !== title;
      // Who changes it by hand copies the text without marks.
      const marked = !changed ? t.marked : byHand ? null : markedText(this.#ctx, id, { network: t.network, title, text, media: old.mediaIds.length }, t.account_id === null ? null : getAccount(this.#ctx, t.account_id)?.limits ?? null);
      if (!byHand && changed) {
        const did = await this.#ask(post, t, "edit", (c, cx, now) => c.edit!(cx, now, { title, text: marked ?? text }));
        if (did === "gone") {
          run(this.#ctx.db, "INSERT INTO results (target_id, gone) VALUES (?, 1) ON CONFLICT (target_id) DO UPDATE SET gone = 1", t.id);
          throw new PublishError("fatal", `The post is no longer on ${this.#name(t)}.`);
        }
        if (typeof did === "object") run(this.#ctx.db, "UPDATE post_targets SET remote_id = ?, remote_url = ? WHERE id = ?", did.id, did.url, t.id);
      }
      this.#save(post, () => {
        run(this.#ctx.db, "UPDATE post_targets SET title = CASE WHEN ?1 = ?2 THEN title ELSE ?1 END, text = ?3, marked = ?6, edited_at = ?4, error = NULL WHERE id = ?5", title, old.title, text, this.#ctx.now(), t.id, marked);
        audit(this.#ctx, "user", byHand ? "channel.edited_by_hand" : "channel.edited", { id: t.id, network: t.network });
      });
    });
    this.#tidy(id);
    return getPost(this.#ctx, id);
  }

  #name = (t: TargetRow): string => findNetwork(this.#ctx, t.network)?.name ?? t.network;

  #find(id: number, wanted: number[]): { post: PostRow; rows: TargetRow[] } {
    const post = postRow(this.#ctx, id);
    const rows = targetRows(this.#ctx, id).filter((t) => wanted.includes(t.id));
    if (!rows.length || rows.length !== new Set(wanted).size) throw new UserError("Choose at least one channel of this post.");
    const other = rows.find((t) => t.status !== "sent" && t.status !== "done");
    if (other) throw new UserError(`This post is not online on ${this.#name(other)} any more. Please load the page again.`, 409);
    if (rows.some((t) => this.#busy.has(t.id))) throw new UserError("This is being done right now. Please wait a moment.", 409);
    return { post, rows };
  }

  /** The channels work side by side. A problem in one is noted there and does not stop the others. */
  async #each(rows: TargetRow[], what: "edit" | "remove", work: (t: TargetRow) => Promise<void>): Promise<void> {
    const ctx = this.#ctx;
    await Promise.all(rows.map((t) => {
      const job = work(t).catch((e: unknown) => {
        const known = e instanceof PublishError ? e : null;
        if (!known) console.error(`${what} on ${t.network} failed unexpectedly:`, e);
        if (known?.login) run(ctx.db, "UPDATE accounts SET status = 'error', last_error = ? WHERE id = ?", known.message, t.account_id);
        const message = known?.message ?? "Something unexpected happened. The details are in the app's log.";
        run(ctx.db, "UPDATE post_targets SET error = ? WHERE id = ?", `${known && known.kind !== "fatal" ? "Not finished" : what === "edit" ? "Not changed" : "Not deleted"}. ${message}${known && known.kind !== "fatal" ? " Try again in a moment." : ""}`, t.id);
        audit(ctx, "user", "channel.problem", { id: t.id, network: t.network, what, kind: known?.kind ?? "unexpected", ...(known?.said !== undefined && { code: known.code, said: known.said }) });
      }).finally(() => this.#busy.delete(t.id));
      this.#busy.set(t.id, job);
      return job;
    }));
  }

  async #ask(post: PostRow, t: TargetRow, what: "edit" | "remove", work: (c: Connector, cx: ConnectorCtx, now: OnlinePost) => Promise<Changed>): Promise<Changed> {
    const ctx = this.#ctx;
    // Asked again here, because a time limit may have passed while the owner was typing.
    const way = waysOf(ctx, post, t, this.#name(t))?.[what];
    const c = connector(ctx, t.network);
    if (way?.by !== "app" || !c || t.account_id === null || t.remote_id === null) throw new PublishError("fatal", way?.note ?? "The app cannot do this here.");
    const state = JSON.parse(t.state) as Record<string, unknown>;
    const { title, text, mediaIds } = contentOf(post, t);
    return work(
      c,
      connectorCtx(ctx, c, await freshCredentials(ctx, t.account_id), { state, saveState: () => run(ctx.db, "UPDATE post_targets SET state = ? WHERE id = ?", JSON.stringify(state), t.id) }),
      { id: t.remote_id, title, text: t.marked ?? text, media: mediaIds.length, sentAt: t.sent_at ?? 0, options: settledOf(t) },
    );
  }

  #save(post: PostRow, work: () => void): void {
    transaction(this.#ctx.db, () => {
      work();
      run(this.#ctx.db, "UPDATE posts SET updated_at = ? WHERE id = ?", this.#ctx.now(), post.id);
    });
  }

  /** When no channel shows the old main text any more, the new one takes its place. What is online or approved stays the same. */
  #tidy(id: number): void {
    const { db } = this.#ctx;
    transaction(db, () => {
      const rows = targetRows(this.#ctx, id);
      const over = (t: TargetRow) => t.status === "removed" || t.status === "skipped";
      const live = rows.filter((t) => !over(t));
      for (const field of ["title", "text"] as const) {
        const base = live[0]?.[field];
        if (base == null || live.some((t) => t[field] === null)) continue;
        for (const t of rows) if (t[field] === null) run(db, `UPDATE post_targets SET ${field} = ? WHERE id = ?`, postRow(this.#ctx, id)[field], t.id);
        run(db, `UPDATE posts SET ${field} = ? WHERE id = ?`, base, id);
        run(db, `UPDATE post_targets SET ${field} = NULL WHERE post_id = ? AND ${field} = ?`, id, base);
      }
    });
  }
}

export function onlineRoutes(app: Hono<any>, online: Online, read: <T extends z.ZodType>(c: Context, schema: T) => Promise<z.infer<T>>, param: (c: Context) => number): void {
  const target = z.number().int();
  const byHand = z.boolean().default(false);
  app.post("/api/posts/:id/online/remove", async (c) => {
    const input = await read(c, z.object({ targets: z.array(target).min(1).max(200), byHand }));
    return c.json(await online.remove(param(c), input.targets, input.byHand));
  });
  app.post("/api/posts/:id/online/edit", async (c) => {
    const input = await read(c, z.object({ changes: z.array(z.object({ target, title: z.string().max(300).optional(), text: z.string().max(100_000) })).min(1).max(200), byHand }));
    return c.json(await online.edit(param(c), input.changes, input.byHand));
  });
}
