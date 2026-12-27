import fs from "node:fs/promises";
import { setTimeout as pause } from "node:timers/promises";
import { connectorCtx, freshCredentials } from "./accounts.ts";
import { connector } from "./connectors/index.ts";
import { type MediaFile, PublishError } from "./connectors/types.ts";
import { audit, type Ctx, getSettings } from "./context.ts";
import { stopped } from "./place.ts";
import { all, one, run } from "./db.ts";
import { findNetwork } from "./networks.ts";
import { mediaPath, type MediaRow } from "./media.ts";
import { contentOf, filesOf, isApproved, postRow, settle, settledOf, type TargetRow } from "./posts.ts";

const RETRY_AFTER = [60_000, 300_000, 900_000];
const EVERY = 5_000;

/**
 * Sends approved posts at their time. This is ordinary code: no AI takes part in it.
 * Rule: a post goes out exactly as approved, and never twice without the user deciding.
 */
export class Publisher {
  #ctx: Ctx;
  #timer: NodeJS.Timeout | null = null;
  /** Accounts that are posting right now. A slow one, for example with a video, does not hold up the others. */
  #busy = new Map<number | string, Promise<void>>();
  #closing = new AbortController();

  constructor(ctx: Ctx) {
    this.#ctx = ctx;
  }

  start(): void {
    this.recover();
    this.#timer = setInterval(() => void this.tick(), EVERY);
    void this.tick();
  }

  async stop(): Promise<void> {
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = null;
    this.#closing.abort();
    await Promise.all(this.#busy.values());
  }

  /** Resolves when nothing is being sent. */
  idle = (): Promise<unknown> => Promise.all(this.#busy.values());

  /** After a crash or power cut, nobody knows whether a half-sent post is online. The user checks. */
  recover(): void {
    run(this.#ctx.db, "UPDATE post_targets SET status = 'unknown', error = 'The app stopped while posting. Please check whether the post is online.' WHERE status = 'sending'");
  }

  /** Starts everything that is due, and resolves when nothing is being sent any more. */
  async tick(): Promise<void> {
    try {
      this.#start();
    } catch (e) {
      console.error("Publisher:", e);
    }
    await Promise.all(this.#busy.values());
  }

  #start(): void {
    const ctx = this.#ctx;
    if (stopped(ctx)) return;
    const { lateMinutes } = getSettings(ctx);
    const now = ctx.now();
    const due = all<TargetRow & { scheduled_at: number }>(
      ctx.db,
      `SELECT t.*, p.scheduled_at FROM post_targets t JOIN posts p ON p.id = t.post_id
       WHERE p.status = 'approved' AND p.scheduled_at <= ?1 AND t.status = 'queued' AND (t.next_try_at IS NULL OR t.next_try_at <= ?1)
       ORDER BY p.scheduled_at, t.id LIMIT 100`,
      now,
    );
    const ready: TargetRow[] = [];
    for (const t of due) {
      if (t.attempts === 0 && !t.assisted && now - t.scheduled_at > lateMinutes * 60_000) {
        run(ctx.db, "UPDATE post_targets SET status = 'missed', error = 'The app was not running at the planned time.' WHERE id = ? AND status = 'queued'", t.id);
      } else ready.push(t);
    }
    // Accounts work side by side. One account posts in order.
    for (const [key, list] of Map.groupBy(ready, (t) => t.account_id ?? `a${t.id}`)) {
      if (this.#busy.has(key)) continue;
      const work = async () => {
        for (const t of list) {
          if (stopped(ctx) || this.#closing.signal.aborted) return;
          await this.#send(t.id);
          settle(ctx, t.post_id);
        }
      };
      this.#busy.set(key, work().catch((e: unknown) => console.error("Publisher:", e)).finally(() => this.#busy.delete(key)));
    }
  }

  async #send(id: number): Promise<void> {
    const ctx = this.#ctx;
    // Taking the job and marking it are one step, so it cannot be taken twice. While it waited for its account,
    // the owner may have moved it to another day. So everything is asked and read afresh here.
    const t = one<TargetRow>(
      ctx.db,
      `UPDATE post_targets SET status = 'sending', attempts = attempts + 1
       WHERE id = ?1 AND status = 'queued' AND (next_try_at IS NULL OR next_try_at <= ?2)
         AND EXISTS (SELECT 1 FROM posts p WHERE p.id = post_id AND p.status = 'approved' AND p.scheduled_at <= ?2)
       RETURNING *`,
      id, ctx.now(),
    );
    if (!t) return;
    const finish = (status: string, fields: { error?: string | null; id?: string; url?: string; next?: number } = {}) =>
      run(
        ctx.db, "UPDATE post_targets SET status = ?, error = ?, remote_id = COALESCE(?, remote_id), remote_url = COALESCE(?, remote_url), next_try_at = ?, sent_at = ? WHERE id = ?",
        status, fields.error ?? null, fields.id ?? null, fields.url ?? null, fields.next ?? null, status === "sent" ? ctx.now() : null, t.id,
      );

    const name = findNetwork(ctx, t.network)?.name ?? t.network;
    try {
      const post = postRow(ctx, t.post_id);
      if (!isApproved(ctx, post, t)) {
        finish("failed", { error: "This post changed after it was approved, so it was not sent. Please approve it again." });
        return;
      }
      if (t.assisted) {
        finish("assist");
        return;
      }
      const c = connector(ctx, t.network);
      if (!c || t.account_id === null) throw new PublishError("fatal", `${name}: the account is no longer connected.`);
      const { title, text, mediaIds } = contentOf(post, t);
      const options = settledOf(t);
      const files = filesOf(ctx, t.network, mediaIds, options);
      const open = (m: MediaRow): MediaFile => ({
        ...(m.width && m.height && { width: m.width, height: m.height }),
        name: m.name, mime: m.mime, size: m.size, alt: m.alt, ai: m.ai, mark: m.sha256,
        read: () => fs.readFile(mediaPath(ctx, m)).catch(() => {
          throw new PublishError("fatal", `The file ${m.name} is missing.`);
        }),
      });
      const { cover, paper, story } = files;
      const state = JSON.parse(t.state) as Record<string, unknown>;
      const result = await c.publish(
        connectorCtx(ctx, c, await freshCredentials(ctx, t.account_id), {
          idempotencyKey: `md-${post.created_at}-${t.id}`,
          state,
          sleep: (ms) => pause(ms, undefined, { signal: this.#closing.signal }).catch(() => {
            throw new PublishError("retry", "The app was closed before the post went out.");
          }),
          saveState: () => run(ctx.db, "UPDATE post_targets SET state = ? WHERE id = ?", JSON.stringify(state), t.id),
        }),
        {
          title, text: t.marked ?? text, media: files.media.map(open), ...(t.settled !== null && { options }),
          ...(cover && { cover: open(cover) }), ...(paper && { paper: open(paper) }), ...(story && { story: open(story) }),
        },
      );
      finish(result.waits ? "assist" : "sent", { ...result, error: result.waits ?? result.note });
      audit(ctx, "publisher", result.waits ? "channel.handed_over" : "channel.sent", { target: t.id, network: t.network, url: result.url });
    } catch (e) {
      const known = e instanceof PublishError ? e : null;
      const attempt = t.attempts;
      // Channels then shows it, with the button to connect again.
      if (known?.login) run(ctx.db, "UPDATE accounts SET status = 'error', last_error = ? WHERE id = ?", known.message, t.account_id);
      if (known?.kind === "retry" && attempt <= RETRY_AFTER.length) {
        const wait = Math.max(RETRY_AFTER[attempt - 1]!, known.retryAfter ?? 0);
        finish("queued", { error: `${known.message} Trying again automatically.`, next: ctx.now() + wait });
      } else if (known && known.kind !== "unknown") {
        finish("failed", { error: known.message });
      } else {
        if (!known) console.error(`Publishing to ${t.network} failed unexpectedly:`, e);
        finish("unknown", { error: `${known?.message ?? "Something unexpected happened while posting."} Please check before you send it again.` });
      }
      audit(ctx, "publisher", "channel.problem", { target: t.id, network: t.network, kind: known?.kind ?? "unexpected", ...(known?.said !== undefined && { code: known.code, said: known.said }) });
    }
  }
}
