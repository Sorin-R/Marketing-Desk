import { createHash } from "node:crypto";
import { judge } from "../shared/judge.ts";
import { hasOf, type Hint, OPTIONS, type Options, settleOptions } from "../shared/options.ts";
import { coverFor, pictureFor } from "../shared/pictures.ts";
import { localToUtc, utcToLocal } from "../shared/time.ts";
import type { Account, Post, PostStatus, Target, TargetInput, TargetStatus } from "../shared/types.ts";
import { getAccount, listAccounts, tidy } from "./accounts.ts";
import { audit, type Ctx, getSettings, UserError } from "./context.ts";
import { all, one, run, transaction } from "./db.ts";
import { markedLink, markedText } from "./marks.ts";
import { findNetwork } from "./networks.ts";
import { mediaByIds, mediaForNetwork, type MediaRow, mediaView } from "./media.ts";
import { isAutomatic, numbersOf } from "./results.ts";
import { waysOf } from "./ways.ts";
import type { PostNumbers } from "../shared/results.ts";

export interface PostRow {
  id: number; title: string; campaign: string; text: string; media: string; status: PostStatus; scheduled_at: number | null;
  author: "user" | "agent"; approved_at: number | null; approved_hash: string | null; created_at: number; updated_at: number;
}
export interface TargetRow {
  id: number; post_id: number; network: string; account_id: number | null; assisted: number; title: string | null; text: string | null; media: string | null; status: TargetStatus;
  attempts: number; next_try_at: number | null; state: string; remote_id: string | null; remote_url: string | null; error: string | null; sent_at: number | null;
  edited_at: number | null; removed_at: number | null;
  /** The text with marked links, if it was approved so. */
  marked: string | null;
  /** Settings of this post on this channel, and all that counted when it was approved. See shared/options.ts. */
  options: string | null;
  settled: string | null;
}

/** What one channel gets, or got. */
export const contentOf = (post: Pick<PostRow, "title" | "text" | "media">, t: Pick<TargetRow, "title" | "text" | "media">) =>
  ({ title: t.title ?? post.title, text: t.text ?? post.text, mediaIds: JSON.parse(t.media ?? post.media) as number[] });

export interface PostInput {
  title: string;
  campaign: string;
  text: string;
  mediaIds: number[];
  targets: TargetInput[];
  /** Wall-clock time in the business's time zone. null means: as soon as it is approved. */
  scheduledLocal: string | null;
}

/** Already public, or possibly public. These are never changed or sent again without the user deciding. */
const LOCKED: TargetStatus[] = ["sent", "done", "unknown", "sending", "removed"];

export const postRow = (ctx: Ctx, id: number): PostRow => {
  const row = one<PostRow>(ctx.db, "SELECT * FROM posts WHERE id = ?", id);
  if (!row) throw new UserError("This post no longer exists.", 404);
  return row;
};
export const targetRows = (ctx: Ctx, postId: number): TargetRow[] => all<TargetRow>(ctx.db, "SELECT * FROM post_targets WHERE post_id = ? ORDER BY id", postId);

const parse = (json: string | null): Options | null => (json === null ? null : (JSON.parse(json) as Options));
/** What was approved for this channel. Empty for a post from before the app knew settings. */
export const settledOf = (t: Pick<TargetRow, "settled">): Options => parse(t.settled) ?? {};
/** The files of one channel, as they go out. */
export function filesOf(ctx: Ctx, network: string, mediaIds: number[], o: Options): { media: MediaRow[]; cover: MediaRow | null; paper: MediaRow | null; story: MediaRow | null } {
  const files = mediaByIds(ctx, mediaIds);
  const media = mediaForNetwork(files, network, o);
  const beside = (id: unknown) => (typeof id === "number" ? (mediaByIds(ctx, [id])[0] ?? null) : null);
  const cover = beside(o.cover);
  return { media, cover: cover && coverFor(cover, network === "wordpress" ? { width: 16, height: 9 } : media.find((m) => m.mime.startsWith("video/"))), paper: beside(o.paper), story: o.story === true && files[0] ? pictureFor(network, files[0], { as: "story" }) : null };
}

/** A fingerprint of everything that becomes public. The publisher compares it with the approved one. */
export function contentHash(ctx: Ctx, post: PostRow, t: Pick<TargetRow, "network" | "account_id" | "assisted" | "title" | "text" | "media" | "marked" | "settled">): string {
  const { title, text, mediaIds } = contentOf(post, t);
  const { media, cover, paper, story } = filesOf(ctx, t.network, mediaIds, settledOf(t));
  return createHash("sha256").update(JSON.stringify([
    title, text, media.map((m) => [m.sha256, m.alt]), t.network, t.account_id, t.assisted, ...(t.marked === null ? [] : [t.marked]),
    ...(t.settled === null ? [] : [{ settled: t.settled, files: [cover, paper, story].map((f) => f?.sha256 ?? null) }]),
  ])).digest("hex");
}

const wholeHash = (ctx: Ctx, post: PostRow, targets: TargetRow[]) => JSON.stringify(Object.fromEntries(targets.map((t) => [t.id, contentHash(ctx, post, t)])));

export function isApproved(ctx: Ctx, post: PostRow, t: TargetRow): boolean {
  if (!post.approved_hash) return false;
  return (JSON.parse(post.approved_hash) as Record<string, string>)[t.id] === contentHash(ctx, post, t);
}

/** What the settings would be if the post were approved now. Whoever publishes by hand chooses them there. */
function settleNow(ctx: Ctx, post: PostRow, t: TargetRow, account: Account | null, files: MediaRow[]): Options {
  if (!account) return {};
  const o = settleOptions(t.network, account.usual, parse(t.options), hasOf(files));
  for (const key of ["link", "redeem"]) if (typeof o[key] === "string") o[key] = markedLink(ctx, post.id, t.network, o[key]);
  return o;
}

/** What the marks would be if the post were approved now. */
const marksNow = (ctx: Ctx, post: PostRow, t: TargetRow, account: Account | null): string | null => {
  const { title, text, mediaIds } = contentOf(post, t);
  return markedText(ctx, post.id, { network: t.network, title, text, media: mediaIds.length }, account?.limits ?? null);
};

function targetView(ctx: Ctx, t: TargetRow, post: PostRow, files: MediaRow[], account: Account | null, timezone: string, result: PostNumbers | null): Target {
  const settled = t.status === "idle" ? settleNow(ctx, post, t, account, files) : settledOf(t);
  const { media, cover, paper } = filesOf(ctx, t.network, files.map((f) => f.id), settled);
  const name = findNetwork(ctx, t.network)?.name ?? t.network;
  const problems: string[] = [];
  let hints: Hint[] = [];
  if (!LOCKED.includes(t.status)) {
    const words = { title: t.title ?? post.title, text: t.text ?? post.text };
    if (!t.assisted && !account) problems.push(`${name}: the account was disconnected. Choose another one.`);
    else if (account) {
      const seen = judge(name, account, settled, files, words, { now: ctx.now(), timezone });
      problems.push(...seen.problems);
      if ((settled.cover && !cover) || (settled.paper && !paper)) problems.push(`${name}: the ${settled.paper && !paper ? "PDF" : "cover"} no longer exists. Choose it again.`);
      hints = seen.hints;
    } else if (!words.text.trim() && !media.length) problems.push(`${name}: the text is empty.`);
  }
  return {
    id: t.id, network: t.network, networkName: name, accountId: t.account_id, accountLabel: account?.label ?? null, assisted: !!t.assisted, title: t.title, text: t.text, media: t.media === null ? null : files.map(mediaView),
    marked: t.status === "idle" ? marksNow(ctx, post, t, account) : t.marked, status: t.status, remoteUrl: t.remote_url, error: t.error, sentAt: t.sent_at, editedAt: t.edited_at, removedAt: t.removed_at, online: result?.gone ? null : waysOf(ctx, post, t, name), problems, result, automatic: isAutomatic(ctx, t),
    options: parse(t.options), settled, cover: cover && mediaView(cover), paper: paper && mediaView(paper), hints,
  };
}

function toView(ctx: Ctx, post: PostRow, targets: TargetRow[], accounts: Map<number, Account>, timezone: string, results: Map<number, PostNumbers>): Post {
  const media = mediaByIds(ctx, JSON.parse(post.media) as number[]);
  return {
    id: post.id, title: post.title, campaign: post.campaign, text: post.text, media: media.map(mediaView), status: post.status, scheduledAt: post.scheduled_at,
    scheduledLocal: post.scheduled_at === null ? null : utcToLocal(post.scheduled_at, timezone), author: post.author, updatedAt: post.updated_at,
    targets: targets.map((t) => targetView(ctx, t, post, t.media === null ? media : mediaByIds(ctx, JSON.parse(t.media) as number[]), t.account_id === null ? null : (accounts.get(t.account_id) ?? null), timezone, results.get(t.id) ?? null)),
  };
}

const accountMap = (ctx: Ctx) => new Map(listAccounts(ctx).map((a) => [a.id, a]));

export function getPost(ctx: Ctx, id: number): Post {
  const targets = targetRows(ctx, id);
  return toView(ctx, postRow(ctx, id), targets, accountMap(ctx), getSettings(ctx).timezone, numbersOf(ctx, targets.map((t) => t.id)));
}

export function listPosts(ctx: Ctx, filter: { from?: number; to?: number; status?: PostStatus; limit?: number } = {}): Post[] {
  const rows = all<PostRow>(
    ctx.db,
    `SELECT * FROM posts WHERE (?1 IS NULL OR scheduled_at >= ?1) AND (?2 IS NULL OR scheduled_at < ?2) AND (?3 IS NULL OR status = ?3)
     ORDER BY COALESCE(scheduled_at, updated_at) DESC, id DESC LIMIT ?4`,
    filter.from ?? null, filter.to ?? null, filter.status ?? null, filter.limit ?? 500,
  );
  return views(ctx, rows);
}

/** These posts, in this order. */
export function getPosts(ctx: Ctx, ids: number[]): Post[] {
  const rows = new Map(all<PostRow>(ctx.db, "SELECT p.* FROM posts p JOIN json_each(?) j ON j.value = p.id", JSON.stringify(ids)).map((r) => [r.id, r]));
  return views(ctx, ids.flatMap((id) => rows.get(id) ?? []));
}

function views(ctx: Ctx, rows: PostRow[]): Post[] {
  if (!rows.length) return [];
  const targets = all<TargetRow>(ctx.db, `SELECT * FROM post_targets WHERE post_id IN (${rows.map(() => "?").join(",")}) ORDER BY id`, ...rows.map((r) => r.id));
  const byPost = Map.groupBy(targets, (t) => t.post_id);
  const results = numbersOf(ctx, targets.map((t) => t.id));
  const accounts = accountMap(ctx);
  const { timezone } = getSettings(ctx);
  return rows.map((r) => toView(ctx, r, byPost.get(r.id) ?? [], accounts, timezone, results));
}

function checkInput(ctx: Ctx, input: PostInput) {
  const settings = getSettings(ctx);
  const checkFiles = (ids: number[]) => {
    const files = mediaByIds(ctx, ids);
    if (files.length !== ids.length) throw new UserError("One of the files no longer exists.");
    if (files.some((m) => m.mime === "application/pdf")) throw new UserError("A PDF can only go to LinkedIn. Choose LinkedIn in the post, and add it there.");
  };
  checkFiles(input.mediaIds);
  const seen = new Set<string>();
  const targets = input.targets.map((t) => {
    const n = findNetwork(ctx, t.network);
    if (!n) throw new UserError(`Unknown network: ${t.network}`);
    if (n.notPosts) throw new UserError(`${n.name} takes no normal posts.`);
    if (n.restricted && !settings.allowRestricted) throw new UserError(`${n.name} is switched off. Sanctions rules may apply, so it has to be allowed in Settings first.`);
    const accountId = t.accountId ?? null;
    if (accountId !== null && getAccount(ctx, accountId)?.network !== t.network) throw new UserError(`${n.name}: this account is not connected.`);
    if (accountId === null && !n.compose) throw new UserError(`${n.name} needs a connected account.`);
    const key = `${t.network}/${accountId}`;
    if (seen.has(key)) throw new UserError(`${n.name} was chosen twice.`);
    seen.add(key);
    if (t.mediaIds) checkFiles(t.mediaIds);
    const options = t.options === undefined ? undefined : tidy(t.network, t.options);
    for (const f of OPTIONS[t.network] ?? []) {
      const id = f.type === "cover" || f.type === "paper" ? options?.[f.key] : undefined;
      if (typeof id !== "number") continue;
      const file = mediaByIds(ctx, [id])[0];
      if (!(f.type === "paper" ? file?.mime === "application/pdf" : file && ["image/jpeg", "image/png"].includes(file.mime))) throw new UserError(`${n.name}: choose the ${f.type === "paper" ? "PDF" : "cover"} again.`);
    }
    return { network: t.network, accountId, text: t.text?.trim() ? t.text : null, title: t.title === undefined ? undefined : t.title?.trim() || null, options, mediaIds: t.mediaIds };
  });
  let scheduledAt: number | null = null;
  if (input.scheduledLocal) {
    try {
      scheduledAt = localToUtc(input.scheduledLocal, settings.timezone);
    } catch (e) {
      throw new UserError((e as Error).message);
    }
  }
  return { targets, scheduledAt };
}

function insertTarget(ctx: Ctx, postId: number, t: { network: string; accountId: number | null; text: string | null; title?: string | null; options?: Options | null; mediaIds?: number[] | null }) {
  run(
    ctx.db, "INSERT INTO post_targets (post_id, network, account_id, assisted, text, title, options, media) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    postId, t.network, t.accountId, t.accountId === null ? 1 : 0, t.text, t.title ?? null, t.options ? JSON.stringify(t.options) : null, t.mediaIds ? JSON.stringify(t.mediaIds) : null,
  );
}

export function createPost(ctx: Ctx, input: PostInput, author: "user" | "agent", submit: boolean): Post {
  const { targets, scheduledAt } = checkInput(ctx, input);
  const id = transaction(ctx.db, () => {
    const now = ctx.now();
    const post = run(
      ctx.db, "INSERT INTO posts (title, campaign, text, media, status, scheduled_at, author, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
      input.title.trim(), input.campaign.trim(), input.text, JSON.stringify(input.mediaIds), submit ? "review" : "draft", scheduledAt, author, now, now,
    );
    for (const t of targets) insertTarget(ctx, post.id, t);
    audit(ctx, author, "post.created", { id: post.id });
    return post.id;
  });
  return getPost(ctx, id);
}

/** Any change withdraws the approval. Parts that are already public stay as they are. */
export function updatePost(ctx: Ctx, id: number, input: PostInput, author: "user" | "agent", submit: boolean): Post {
  const { targets, scheduledAt } = checkInput(ctx, input);
  transaction(ctx.db, () => {
    const old = postRow(ctx, id);
    const existing = targetRows(ctx, id);
    if (existing.some((t) => t.status === "sending")) throw new UserError("This post is being published right now. Try again in a moment.", 409);
    const locked = existing.filter((t) => LOCKED.includes(t.status));
    // What is online does not change with the post, so it is noted there.
    for (const t of locked) run(ctx.db, "UPDATE post_targets SET title = COALESCE(title, ?), text = COALESCE(text, ?), media = COALESCE(media, ?) WHERE id = ?", old.title, old.text, old.media, t.id);
    run(
      ctx.db, "UPDATE posts SET title = ?, campaign = ?, text = ?, media = ?, status = ?, scheduled_at = ?, approved_at = NULL, approved_hash = NULL, updated_at = ? WHERE id = ?",
      input.title.trim(), input.campaign.trim(), input.text, JSON.stringify(input.mediaIds), submit ? "review" : "draft", scheduledAt, ctx.now(), id,
    );
    // A new row starts clean, so an email that reached half of its readers must keep its old row and notes.
    for (const t of existing) {
      if (locked.includes(t)) continue;
      const next = targets.find((n) => n.network === t.network && n.accountId === t.account_id);
      if (next) {
        run(
          ctx.db, "UPDATE post_targets SET text = ?, title = ?, options = ?, media = ?, settled = NULL, marked = NULL, status = 'idle', attempts = 0, next_try_at = NULL, error = NULL WHERE id = ?",
          next.text, next.title === undefined ? t.title : next.title, next.options === undefined ? t.options : next.options && JSON.stringify(next.options),
          next.mediaIds === undefined ? t.media : next.mediaIds && JSON.stringify(next.mediaIds), t.id,
        );
      }
      else run(ctx.db, "DELETE FROM post_targets WHERE id = ?", t.id);
    }
    for (const t of targets) if (!existing.some((e) => e.network === t.network && e.account_id === t.accountId)) insertTarget(ctx, id, t);
    audit(ctx, author, "post.changed", { id });
  });
  return getPost(ctx, id);
}

/** The post as it could be saved again, without the parts that are online. */
export const inputOf = (post: Post): PostInput => ({
  title: post.title, campaign: post.campaign, text: post.text, mediaIds: post.media.map((m) => m.id), scheduledLocal: post.scheduledLocal,
  targets: post.targets.filter((t) => !LOCKED.includes(t.status)).map(({ network, accountId, text, title, options, media }) => ({ network, accountId, text, title, options, mediaIds: media && media.map((m) => m.id) })),
});

/** Puts a picture into the part of a post that is not online yet, in the place of `old` wherever the post has that one. */
export function putPicture(ctx: Ctx, post: Post, picture: number, author: "user" | "agent", old?: number): Post {
  const input = inputOf(post);
  const all = [input.mediaIds, ...input.targets.flatMap((t) => t.mediaIds ?? [])].flat();
  const swap = (ids: number[]) => ids.map((x) => (x === old ? picture : x));
  if (old === undefined || !all.includes(old)) return updatePost(ctx, post.id, { ...input, mediaIds: [...input.mediaIds, picture] }, author, true);
  return updatePost(ctx, post.id, { ...input, mediaIds: swap(input.mediaIds), targets: input.targets.map((t) => ({ ...t, mediaIds: t.mediaIds && swap(t.mediaIds) })) }, author, true);
}

/** Who decided: the owner on the screen of the app, or on their phone. */
export type Decider = "user" | "phone";

/** Why this post cannot be approved now, in words for the owner. */
export function hindrance(ctx: Ctx, view: Post): string | null {
  const open = view.targets.filter((t) => t.status === "idle");
  if (!open.length) return "Choose at least one channel.";
  const problems = open.flatMap((t) => t.problems);
  if (problems.length) return problems.join(" ");
  if (view.scheduledAt !== null && view.scheduledAt < ctx.now() - 60_000) return "The planned time has passed. Choose a new time, or clear it to publish now.";
  return null;
}

/** Only the owner reaches this: signed in, or on the phone they connected. The AI has no tool for it. */
export function approvePost(ctx: Ctx, id: number, by: Decider = "user"): Post {
  const view = getPost(ctx, id);
  if (view.status !== "draft" && view.status !== "review") throw new UserError("This post is already approved.", 409);
  const problem = hindrance(ctx, view);
  if (problem) throw new UserError(problem);
  const now = ctx.now();
  transaction(ctx.db, () => {
    const post = postRow(ctx, id);
    // Marks and settings are written down now, so that exactly this goes out, whatever is changed in the app until then.
    for (const t of targetRows(ctx, id)) {
      if (t.status !== "idle") continue;
      const seen = view.targets.find((v) => v.id === t.id);
      run(ctx.db, "UPDATE post_targets SET marked = ?, settled = ? WHERE id = ?", seen?.marked ?? null, seen && Object.keys(seen.settled).length ? JSON.stringify(seen.settled) : null, t.id);
    }
    run(ctx.db, "UPDATE posts SET status = 'approved', approved_at = ?, approved_hash = ?, scheduled_at = COALESCE(scheduled_at, ?), updated_at = ? WHERE id = ?", now, wholeHash(ctx, post, targetRows(ctx, id)), now, now, id);
    run(ctx.db, "UPDATE post_targets SET status = 'queued', attempts = 0, next_try_at = NULL, error = NULL WHERE post_id = ? AND status = 'idle'", id);
    audit(ctx, by, "post.approved", { id });
  });
  return getPost(ctx, id);
}

/** Takes an approved post back before it is published. */
export function withdrawPost(ctx: Ctx, id: number, by: Decider = "user"): Post {
  transaction(ctx.db, () => {
    if (postRow(ctx, id).status !== "approved") throw new UserError("This post is not waiting to be published.", 409);
    if (targetRows(ctx, id).some((t) => t.status === "sending")) throw new UserError("This post is being published right now.", 409);
    run(ctx.db, "UPDATE posts SET status = 'review', approved_at = NULL, approved_hash = NULL, updated_at = ? WHERE id = ?", ctx.now(), id);
    run(ctx.db, "UPDATE post_targets SET status = 'idle', marked = NULL, settled = NULL, next_try_at = NULL WHERE post_id = ? AND status IN ('queued', 'missed', 'assist')", id);
    audit(ctx, by, "post.withdrawn", { id });
  });
  return getPost(ctx, id);
}

export function deletePost(ctx: Ctx, id: number): void {
  transaction(ctx.db, () => {
    postRow(ctx, id);
    if (targetRows(ctx, id).some((t) => t.status === "sending")) throw new UserError("This post is being published right now.", 409);
    run(ctx.db, "DELETE FROM posts WHERE id = ?", id);
    audit(ctx, "user", "post.deleted", { id });
  });
}

/** A post is finished when neither the publisher nor the user has anything left to do for it. */
export function settle(ctx: Ctx, postId: number): void {
  run(
    ctx.db, `UPDATE posts SET status = 'finished', updated_at = ? WHERE id = ? AND status = 'approved'
     AND NOT EXISTS (SELECT 1 FROM post_targets WHERE post_id = posts.id AND status IN ('queued', 'sending', 'missed', 'assist', 'unknown'))`,
    ctx.now(), postId,
  );
}

export type TargetAction = "send" | "posted" | "skip";

/** What the user decides about one channel after something did not go to plan. */
export function decideTarget(ctx: Ctx, id: number, action: TargetAction, url?: string, by: Decider = "user"): Post {
  const postId = transaction(ctx.db, () => {
    const t = one<TargetRow>(ctx.db, "SELECT * FROM post_targets WHERE id = ?", id);
    if (!t) throw new UserError("This channel no longer exists.", 404);
    const post = postRow(ctx, t.post_id);
    const now = ctx.now();
    if (action === "posted") {
      if (t.status !== "assist" && t.status !== "unknown") throw new UserError("This channel is not waiting for you.", 409);
      const link = url?.trim() ? url.trim() : null;
      if (link && !/^https?:\/\//i.test(link)) throw new UserError("The link should start with https://");
      run(ctx.db, "UPDATE post_targets SET status = ?, remote_url = ?, sent_at = ?, error = NULL WHERE id = ?", t.assisted ? "done" : "sent", link, now, id);
    } else if (action === "skip") {
      if (!["assist", "missed", "failed", "unknown", "queued"].includes(t.status)) throw new UserError("This channel cannot be skipped now.", 409);
      run(ctx.db, "UPDATE post_targets SET status = 'skipped', next_try_at = NULL WHERE id = ?", id);
    } else {
      if (!["failed", "missed", "unknown"].includes(t.status)) throw new UserError("This channel cannot be sent again.", 409);
      if (!isApproved(ctx, post, t)) throw new UserError("This post changed after it was approved. Please approve it again.", 409);
      run(ctx.db, "UPDATE posts SET status = 'approved', scheduled_at = CASE WHEN ? = 'missed' THEN ? ELSE scheduled_at END, updated_at = ? WHERE id = ?", t.status, now, now, post.id);
      // One earlier attempt is noted, so the lateness check does not stop it again.
      run(ctx.db, "UPDATE post_targets SET status = 'queued', attempts = 1, next_try_at = NULL, error = NULL WHERE id = ?", id);
    }
    audit(ctx, by, `channel.${action}`, { id, network: t.network });
    return t.post_id;
  });
  settle(ctx, postId);
  return getPost(ctx, postId);
}
