import { postName } from "../shared/find.ts";
import { type AccountNumbers, type ChannelMetric, type ChannelResult, COMMON, ENOUGH_POSTS, hasNumbers, hasResponses, isPart, METRICS, type Metric, type MetricsView, metricName, type Numbers, PART_OF, type PostNumbers, responses, sumUp, type ResultRow, type ResultsView, WATCH_DAYS, type WorksGroup } from "../shared/results.ts";
import { FOUND } from "../shared/sales.ts";
import { utcToLocal } from "../shared/time.ts";
import { connectorCtx, freshCredentials, listAccounts } from "./accounts.ts";
import type { Account } from "../shared/types.ts";
import { connector } from "./connectors/index.ts";
import { type Connector, PublishError, type Reading } from "./connectors/types.ts";
import { audit, type Ctx, getSettings, UserError } from "./context.ts";
import { asleep } from "./place.ts";
import { playbook } from "./playbook.ts";
import { all, one, run } from "./db.ts";
import { findNetwork } from "./networks.ts";
import { salesRows } from "./sales.ts";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const EVERY = 60_000;
/** Followers change slowly. */
const ACCOUNT_PAUSE = 6 * HOUR;
/** A new post changes quickly, an old one hardly at all. */
const pause = (age: number) => (age < DAY ? 2 * HOUR : age < 3 * DAY ? 6 * HOUR : age < 14 * DAY ? DAY : 7 * DAY);

interface Target { id: number; network: string; account_id: number | null; assisted: number; status: string; remote_id: string | null }
/** The network tells the app how this post does. */
export const isAutomatic = (ctx: Ctx, t: Target): boolean => t.status === "sent" && !t.assisted && t.account_id !== null && t.remote_id !== null && !!connector(ctx, t.network)?.numbers;

interface Row { target_id: number; numbers: string; read_at: number | null; by_hand: number; gone: number; note: string | null }
const view = (r: Row): PostNumbers => ({ numbers: JSON.parse(r.numbers) as Numbers, at: r.read_at, byHand: !!r.by_hand, gone: !!r.gone, note: r.note });

export const numbersOf = (ctx: Ctx, targets: number[]): Map<number, PostNumbers> =>
  new Map(all<Row>(ctx.db, "SELECT r.* FROM results r JOIN json_each(?) j ON j.value = r.target_id", JSON.stringify(targets)).map((r) => [r.target_id, view(r)]));

interface Due { id: number; network: string; account_id: number; remote_id: string; sent_at: number; numbers: string | null }

/** Without the numbers that the network left out. */
const known = (n: Numbers): Numbers => Object.fromEntries(Object.entries(n).filter(([, v]) => typeof v === "number" && Number.isFinite(v)));

/** A number that is missing this time keeps its last value. The parts of a number that was read again are replaced together. */
export function merge(old: Numbers, next: Numbers): Numbers {
  const found = known(next);
  const kept = Object.entries(old).filter(([key]) => !isPart(key) || found[PART_OF[key.split(":")[0] as keyof typeof PART_OF]] === undefined);
  return { ...Object.fromEntries(kept), ...found };
}

interface Snapshot { day: string; numbers: { now: Numbers; recent: Numbers }; at: number }
/** The days on which the app read the numbers of a channel, oldest first. */
export const snapshots = (ctx: Ctx, account: number, from: number): Snapshot[] =>
  all<{ day: string; numbers: string; read_at: number }>(ctx.db, "SELECT day, numbers, read_at FROM account_numbers WHERE account_id = ? AND read_at >= ? ORDER BY day", account, from)
    .map((r) => ({ day: r.day, numbers: JSON.parse(r.numbers) as Snapshot["numbers"], at: r.read_at }));

/** Asks the networks how the published posts do. No AI takes part in it, and nothing is changed there. */
export class Results {
  #ctx: Ctx;
  #timer: NodeJS.Timeout | null = null;
  #running: Promise<void> | null = null;
  #closing = false;
  #failed = 0;
  /** Channels whose own numbers could not be read, and when to try again. */
  #later = new Map<number, number>();

  constructor(ctx: Ctx) {
    this.#ctx = ctx;
  }

  start(): void {
    this.#timer = setInterval(() => void this.tick(), EVERY);
    void this.tick();
  }

  async stop(): Promise<void> {
    if (this.#timer) clearInterval(this.#timer);
    this.#closing = true;
    await this.#running;
  }

  idle = (): Promise<unknown> => Promise.resolve(this.#running);

  /** Reads what is due by now. */
  tick(): Promise<void> {
    if (asleep(this.#ctx)) return Promise.resolve();
    return this.#running ?? this.#begin(false);
  }

  /** Reads everything again, because the owner asked. Anything from the last minute is new enough. Says how many answers are missing. */
  async checkNow(): Promise<number> {
    while (this.#running) await this.#running;
    this.#failed = 0;
    await this.#begin(true);
    return this.#failed;
  }

  /** What it is doing right now. */
  busy = (): string | null => (this.#running ? "Reading the numbers" : null);

  #begin(everything: boolean): Promise<void> {
    this.#running = this.#work(everything).catch((e: unknown) => console.error("Results:", e)).finally(() => (this.#running = null));
    return this.#running;
  }

  async #work(everything: boolean): Promise<void> {
    const ctx = this.#ctx;
    const now = ctx.now();
    const due = all<Due>(
      ctx.db,
      `SELECT t.id, t.network, t.account_id, t.remote_id, t.sent_at, r.numbers FROM post_targets t LEFT JOIN results r ON r.target_id = t.id
       WHERE t.status = 'sent' AND t.assisted = 0 AND t.account_id IS NOT NULL AND t.remote_id IS NOT NULL AND COALESCE(r.by_hand, 0) = 0 AND t.sent_at > ?
         -- A story is gone after a day. What it had until then stays. Facebook tells nothing about its stories.
         AND NOT (COALESCE(json_extract(t.settled, '$.as'), '') = 'story' AND (t.network = 'facebook' OR t.sent_at < ${now - 23 * HOUR}))
         AND ${everything ? "COALESCE(r.read_at, 0) <= ?" : "COALESCE(r.next_at, t.sent_at + 3600000) <= ?"}
       ORDER BY t.sent_at DESC`,
      now - WATCH_DAYS * DAY, everything ? now - 60_000 : now,
    );
    const posts = Map.groupBy(due, (t) => t.account_id);
    const channels = all<{ id: number; network: string }>(
      ctx.db, "SELECT id, network FROM accounts a WHERE NOT EXISTS (SELECT 1 FROM account_numbers n WHERE n.account_id = a.id AND n.read_at > ?)", now - (everything ? 60_000 : ACCOUNT_PAUSE),
    ).filter((a) => connector(ctx, a.network)?.account && (everything || (this.#later.get(a.id) ?? 0) <= now));
    await Promise.all([...new Set([...posts.keys(), ...channels.map((a) => a.id)])].map(async (id) => {
      const list = posts.get(id);
      const channel = channels.find((a) => a.id === id);
      if ((!list || (await this.#posts(id, list))) && channel && !this.#closing) await this.#channel(id, channel.network);
    }));
  }

  /** The followers and the other numbers of the channel itself. */
  async #channel(account: number, network: string): Promise<void> {
    const ctx = this.#ctx;
    const c = connector(ctx, network)!;
    try {
      const r = await c.account!(connectorCtx(ctx, c, await freshCredentials(ctx, account)));
      const now = ctx.now();
      const day = utcToLocal(now, getSettings(ctx).timezone).slice(0, 10);
      const found = { now: known(r.now), recent: known(r.recent ?? {}) };
      // From its table, because the owner may have disconnected the account in the meantime.
      run(ctx.db, "INSERT INTO account_numbers (account_id, day, numbers, read_at) SELECT id, ?, ?, ? FROM accounts WHERE id = ? ON CONFLICT(account_id, day) DO UPDATE SET numbers = excluded.numbers, read_at = excluded.read_at", day, JSON.stringify(found), now, account);
      run(ctx.db, "UPDATE accounts SET numbers_note = ? WHERE id = ?", r.note ?? null, account);
      this.#later.delete(account);
    } catch (e) {
      const { problem, note } = this.#problem(e, c.network, account);
      this.#failed++;
      this.#later.set(account, ctx.now() + Math.max(HOUR, problem?.retryAfter ?? 0));
      run(ctx.db, "UPDATE accounts SET numbers_note = ? WHERE id = ?", note, account);
    }
  }

  /** What went wrong, in words for the owner. */
  #problem(e: unknown, network: string, account: number): { problem: PublishError | null; note: string } {
    const problem = e instanceof PublishError ? e : null;
    if (!problem) console.error(`Reading results from ${network} failed unexpectedly:`, e);
    // Channels then shows it, with the button to connect again.
    if (problem?.login) run(this.#ctx.db, "UPDATE accounts SET status = 'error', last_error = ? WHERE id = ?", problem.message, account);
    return { problem, note: `${problem?.message ?? "The app could not read the numbers."}${problem?.login ? "" : " The app tries again later by itself."}` };
  }

  /** Says whether the network still answers, so that asking it for more makes sense. */
  async #posts(account: number, list: Due[]): Promise<boolean> {
    const ctx = this.#ctx;
    const c = connector(ctx, list[0]!.network);
    if (!c?.numbers) return true;
    const size = c.numbersAtOnce ?? 1;
    for (let i = 0; i < list.length && !this.#closing; i += size) {
      const part = list.slice(i, i + size);
      try {
        const found = await c.numbers(connectorCtx(ctx, c, await freshCredentials(ctx, account)), part.map((t) => t.remote_id));
        for (const [n, t] of part.entries()) this.#save(t, found[n] ?? { numbers: {} });
      } catch (e) {
        const { problem, note } = this.#problem(e, c.network, account);
        // A dead key or a network that is down would answer the same for every other post.
        const whole = problem?.login || problem?.kind === "retry";
        for (const t of whole ? list.slice(i) : part) this.#postpone(t, note, whole ? Math.max(HOUR, problem?.retryAfter ?? 0) : pause(ctx.now() - t.sent_at));
        if (whole) return false;
      }
    }
    return true;
  }

  // Both take the target from its table, because the owner may have deleted the post in the meantime.
  #save(t: Due, r: Reading): void {
    const now = this.#ctx.now();
    if (r.id) run(this.#ctx.db, "UPDATE post_targets SET remote_id = ?, remote_url = COALESCE(?, remote_url) WHERE id = ? AND remote_id = ?", r.id, r.url ?? null, t.id, t.remote_id);
    const numbers = JSON.stringify(merge(t.numbers ? (JSON.parse(t.numbers) as Numbers) : {}, r.numbers));
    run(
      this.#ctx.db,
      `INSERT INTO results (target_id, numbers, read_at, next_at, gone, note) SELECT id, ?, ?, ?, ?, ? FROM post_targets WHERE id = ?
       ON CONFLICT(target_id) DO UPDATE SET numbers = excluded.numbers, read_at = excluded.read_at, next_at = excluded.next_at, gone = excluded.gone, note = excluded.note WHERE by_hand = 0`,
      numbers, now, now + pause(now - t.sent_at), r.gone ? 1 : 0, r.note ?? null, t.id,
    );
  }

  #postpone(t: Due, note: string, wait: number): void {
    this.#failed++;
    run(
      this.#ctx.db,
      `INSERT INTO results (target_id, next_at, note) SELECT id, ?, ? FROM post_targets WHERE id = ?
       ON CONFLICT(target_id) DO UPDATE SET next_at = excluded.next_at, note = excluded.note WHERE by_hand = 0`,
      this.#ctx.now() + wait, note, t.id,
    );
  }
}

/** For networks that tell the app nothing: the owner copies the numbers. null takes them away again. */
export function enterNumbers(ctx: Ctx, target: number, numbers: Numbers | null): void {
  const t = one<Target>(ctx.db, "SELECT * FROM post_targets WHERE id = ?", target);
  if (!t) throw new UserError("This channel no longer exists.", 404);
  if (t.status !== "sent" && t.status !== "done") throw new UserError("This post is not online yet.", 409);
  const old = numbersOf(ctx, [target]).get(target);
  if (old && !old.byHand && hasNumbers(old.numbers)) throw new UserError("The app reads these numbers from the network itself.", 409);
  run(ctx.db, "DELETE FROM results WHERE target_id = ?", target);
  if (numbers && hasNumbers(numbers)) run(ctx.db, "INSERT INTO results (target_id, numbers, read_at, by_hand) VALUES (?, ?, ?, 1)", target, JSON.stringify(numbers), ctx.now());
  audit(ctx, "user", "results.entered", { target });
}

/** Names a channel in addresses and lists. Accounts that were disconnected and posts by hand share the one without a number. */
export const channelKey = (network: string, account: number | null) => `${network}/${account ?? ""}`;

interface Full extends Omit<ResultRow, "compared"> { text: string; campaign: string }

/** Everything that went online in the last 90 days, one row for each channel. */
export function load(ctx: Ctx, days = WATCH_DAYS): Full[] {
  const { timezone } = getSettings(ctx);
  const rows = all<Target & { post_id: number; sent_at: number; remote_url: string | null; text: string; title: string; campaign: string; media: string }>(
    ctx.db,
    `SELECT t.id, t.network, t.account_id, t.assisted, t.status, t.remote_id, t.remote_url, t.post_id, t.sent_at, COALESCE(t.text, p.text) AS text, COALESCE(t.title, p.title) AS title, p.campaign, COALESCE(t.media, p.media) AS media
     FROM post_targets t JOIN posts p ON p.id = t.post_id WHERE t.status IN ('sent', 'done', 'removed') AND t.sent_at > ? ORDER BY t.sent_at DESC, t.id DESC`,
    ctx.now() - days * DAY,
  );
  const numbers = numbersOf(ctx, rows.map((r) => r.id));
  const labels = new Map(listAccounts(ctx).map((a) => [a.id, a.label]));
  const videos = new Set(all<{ id: number }>(ctx.db, "SELECT id FROM media WHERE mime LIKE 'video/%'").map((m) => m.id));
  return rows.map((r) => {
    const media = JSON.parse(r.media) as number[];
    return {
      targetId: r.id, postId: r.post_id, name: postName(r), network: r.network, networkName: findNetwork(ctx, r.network)?.name ?? r.network,
      accountLabel: r.account_id === null ? null : (labels.get(r.account_id) ?? null), sentAt: r.sent_at, sentLocal: utcToLocal(r.sent_at, timezone), url: r.status === "removed" ? null : r.remote_url, automatic: isAutomatic(ctx, r),
      // The numbers of a post that the owner deleted still show what works.
      result: r.status === "removed" ? { ...(numbers.get(r.id) ?? { numbers: {}, at: null, byHand: false, note: null }), gone: true } : (numbers.get(r.id) ?? null), channel: channelKey(r.network, r.account_id), thumb: media.length ? { id: media[0]!, video: videos.has(media[0]!) } : null, kind: media.some((m) => videos.has(m)) ? "With a video" : media.length ? "With a picture" : "Text only", text: r.text, campaign: r.campaign,
    };
  });
}

const TIMES: [string, number, number][] = [["Morning, 5 to 11", 5, 11], ["Midday, 11 to 14", 11, 14], ["Afternoon, 14 to 18", 14, 18], ["Evening, 18 to 22", 18, 22]];
const timeOf = (r: Full) => TIMES.find(([, from, to]) => +r.sentLocal.slice(11, 13) >= from && +r.sentLocal.slice(11, 13) < to)?.[0] ?? "Night, 22 to 5";
const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const dayOf = (r: Full) => DAYS[(new Date(`${r.sentLocal}:00Z`).getUTCDay() + 6) % 7]!;
const mean = (list: number[]) => list.reduce((a, b) => a + b, 0) / list.length;

/** `score` is `ratio` with a limit. */
interface Scored { row: Full; ratio: number; score: number }

/**
 * Every post is compared only with the other posts of its own channel, because 20 likes are much in one
 * and little in another. Posts count once they have been online for two days, so that a new one does not look weak.
 */
export function compare(rows: Full[]): { scored: Scored[]; most: number } {
  const settled = rows.filter((r) => r.result?.at && r.result.at - r.sentAt >= 2 * DAY && hasResponses(r.result.numbers));
  const scored: Scored[] = [];
  let most = 0;
  for (const list of Map.groupBy(settled, (r) => r.channel).values()) {
    most = Math.max(most, list.length);
    const usual = mean(list.map((r) => responses(r.result!.numbers)));
    if (list.length < ENOUGH_POSTS || !usual) continue;
    // One post that went around the world must not decide everything, so three times the usual is the most.
    for (const row of list) {
      const ratio = responses(row.result!.numbers) / usual;
      scored.push({ row, ratio, score: Math.min(3, ratio) });
    }
  }
  return { scored, most };
}

export function groups(scored: Scored[]): WorksGroup[] {
  if (!scored.length) return [];
  const usual = mean(scored.map((s) => s.score));
  const group = (title: string, order: string[], of: (r: Full) => string): WorksGroup => {
    const found = Map.groupBy(scored, (s) => of(s.row));
    return { title, items: order.flatMap((label) => { const list = found.get(label) ?? []; return list.length < 3 ? [] : [{ label, posts: list.length, change: mean(list.map((s) => s.score)) / usual - 1 }]; }) };
  };
  return [
    group("Time of day", [...TIMES.map(([label]) => label), "Night, 22 to 5"], timeOf),
    group("Day of the week", DAYS, dayOf),
    group("Kind of post", ["Text only", "With a picture", "With a video"], (r) => r.kind),
  ].filter((g) => g.items.length > 1); // One group alone compares with nothing.
}

const add = (list: number[]) => list.reduce((a, b) => a + b, 0);

/** One number over all posts of a channel that have it. */
function overPosts(key: string, rows: Full[], words?: Partial<Record<Metric, string>>): ChannelMetric {
  const about = isPart(key) ? null : METRICS[key as Metric];
  const found = rows.flatMap((r) => { const value = r.result?.numbers[key as Metric]; return value === undefined ? [] : [{ postId: r.postId, name: r.name, value }]; });
  const values = found.map((f) => f.value);
  // The best of one post says nothing, and neither does the best of many zeros.
  const best = found.length > 1 ? found.reduce((a, b) => (about?.unit === "percent" ? b.value < a.value : b.value > a.value) ? b : a) : null;
  return {
    key, name: metricName(key, words), help: about?.help ?? "", unit: about?.unit, posts: found.length,
    sum: found.length && !about?.noSum ? add(values) : null, average: found.length ? mean(values) : null, best: best?.value || about?.unit === "percent" ? best : null,
  };
}

/** Each number, followed by its parts, the largest first. */
function channelMetrics(rows: Full[], measures: NonNullable<Connector["measures"]>): ChannelMetric[] {
  const keys = new Set(rows.flatMap((r) => Object.keys(r.result?.numbers ?? {})));
  const parts = [...keys].filter(isPart).map((key) => overPosts(key, rows)).sort((a, b) => (b.sum ?? 0) - (a.sum ?? 0));
  // Numbers that were typed in, or that a network used to tell, belong here too.
  return (Object.keys(METRICS) as Metric[]).filter((m) => measures.post.includes(m) || keys.has(m))
    .flatMap((m) => [overPosts(m, rows, measures.words), ...parts.filter((p) => PART_OF[p.key.split(":")[0] as keyof typeof PART_OF] === m)]);
}

function accountNumbers(ctx: Ctx, account: number, days: number, words?: Partial<Record<Metric, string>>): AccountNumbers {
  const { note } = one<{ note: string | null }>(ctx.db, "SELECT numbers_note AS note FROM accounts WHERE id = ?", account)!;
  const list = snapshots(ctx, account, ctx.now() - (days + 1) * DAY);
  const last = list.at(-1) ?? null;
  const about = (key: string) => ({ key, name: metricName(key, words), help: METRICS[key as Metric]?.help ?? "", unit: METRICS[key as Metric]?.unit });
  return {
    at: last?.at ?? null, note,
    now: Object.entries(last?.numbers.now ?? {}).map(([key, value]) => {
      const first = list.find((s) => s.numbers.now[key as Metric] !== undefined)!;
      const { unit: _, ...rest } = about(key);
      return { ...rest, value, ...(first === last ? { change: null, since: null } : { change: value - first.numbers.now[key as Metric]!, since: first.day }) };
    }),
    recent: (Object.keys(METRICS) as Metric[]).flatMap((m) => { const value = last?.numbers.recent[m]; return value === undefined ? [] : [{ ...about(m), value }]; }),
  };
}

function channelResult(ctx: Ctx, key: string, rows: Full[], account: Account | undefined, days: number): ChannelResult {
  const network = key.split("/")[0]!;
  const c = connector(ctx, network);
  const name = rows[0]?.networkName ?? findNetwork(ctx, network)?.name ?? network;
  const counted = rows.filter((r) => r.result && hasNumbers(r.result.numbers));
  const viewed = counted.filter((r) => r.result!.numbers.views !== undefined);
  const views = viewed.length ? add(viewed.map((r) => r.result!.numbers.views!)) : null;
  const both = viewed.filter((r) => hasResponses(r.result!.numbers));
  const seen = add(both.map((r) => r.result!.numbers.views!));
  return {
    key, network, name, label: account?.label ?? null, posts: rows.length, counted: counted.length, views, responses: add(counted.map((r) => responses(r.result!.numbers))),
    rate: seen ? (add(both.map((r) => responses(r.result!.numbers))) / seen) * 100 : null,
    metrics: channelMetrics(rows, c?.measures ?? { post: [] }),
    silent: account && c?.measures ? (c.measures.silent ?? null) : `The app cannot read numbers from ${name}. You can type them in on the Posts page.`,
    account: account && c?.account ? accountNumbers(ctx, account.id, days, c.measures?.words) : null,
  };
}

export function resultsView(ctx: Ctx, days: number, rows = load(ctx)): ResultsView {
  const { scored, most } = compare(rows);
  const works = groups(scored);
  const shown = rows.filter((r) => r.sentAt > ctx.now() - days * DAY);
  const totals = COMMON.flatMap((metric) => {
    const known = shown.flatMap((r) => r.result?.numbers[metric] ?? []);
    return known.length ? [{ metric, sum: known.reduce((a, b) => a + b, 0), posts: known.length }] : [];
  });
  const accounts = new Map(listAccounts(ctx).map((a) => [channelKey(a.network, a.id), a]));
  const byChannel = Map.groupBy(shown, (r) => r.channel);
  // A connected channel has followers, also while nothing was posted there.
  for (const [key, a] of accounts) if (!byChannel.has(key) && connector(ctx, a.network)?.account) byChannel.set(key, []);
  const channels = [...byChannel].map(([key, list]) => channelResult(ctx, key, list, accounts.get(key), days)).sort((a, b) => b.responses - a.responses || b.posts - a.posts);
  const ratio = new Map(scored.map((s) => [s.row.targetId, s.ratio - 1]));
  return {
    days, posts: shown.length, totals, channels, works: { ready: works.length > 0, most, groups: works },
    rows: shown.map(({ text: _text, campaign: _campaign, ...r }) => ({ ...r, compared: ratio.get(r.targetId) ?? null })),
    notes: [...new Set([...shown.flatMap((r) => (r.result?.note && !r.result.gone ? [r.result.note] : [])), ...channels.flatMap((c) => c.account?.note ?? [])])],
    lastAt: Math.max(0, ...shown.map((r) => (r.result && !r.result.byHand ? (r.result.at ?? 0) : 0)), ...channels.map((c) => c.account?.at ?? 0)) || null,
  };
}

/** Everything for the page Metrics: the results, and what its charts need on top. */
export function metricsView(ctx: Ctx, days: number): MetricsView {
  const now = ctx.now(), all = load(ctx, Math.max(WATCH_DAYS, 2 * days));
  const view = resultsView(ctx, days, all.filter((r) => r.sentAt > now - WATCH_DAYS * DAY));
  const earlier = all.filter((r) => r.sentAt <= now - days * DAY && r.sentAt > now - 2 * days * DAY);
  const followers = view.channels.flatMap((c): [string, { day: string; value: number }[]][] => {
    if (!c.account) return [];
    const list = snapshots(ctx, Number(c.key.split("/")[1]), now - (days + 1) * DAY).flatMap((s) => { const value = s.numbers.now.followers; return value === undefined ? [] : [{ day: s.day, value }]; });
    return list.length ? [[c.key, list]] : [];
  });
  return {
    ...view, today: utcToLocal(now, getSettings(ctx).timezone).slice(0, 10), before: sumUp(earlier),
    beforeOf: Object.fromEntries([...Map.groupBy(earlier, (r) => r.channel)].map(([key, list]) => [key, sumUp(list)])), followers: Object.fromEntries(followers),
  };
}

const percent = (change: number) => `${change >= 0 ? "+" : "−"}${Math.abs(Math.round(change * 100))}%`;
const short = (text: string, length: number) => (text.length > length ? `${text.slice(0, length)}…` : text);

/** What the chat assistant gets to see. */
export function resultsForAi(ctx: Ctx, days: number): unknown {
  const rows = load(ctx);
  const v = resultsView(ctx, days, rows);
  const { scored } = compare(rows);
  const about = ({ row: r, score }: Scored) => ({ post_id: r.postId, channel: r.networkName, published_local: r.sentLocal, campaign: r.campaign || undefined, kind: r.kind, text: short(r.text, 400), numbers: Object.fromEntries(Object.entries(r.result!.numbers).filter(([key]) => !isPart(key))), compared_with_usual: percent(score - 1) });
  const sorted = scored.toSorted((a, b) => b.score - a.score), learned = playbook(ctx);
  // Counts only. Names and amounts stay in the app.
  const customers = salesRows(ctx, days).slice(0, 10).map(({ found: f, people, bought }) => ({ found_us_through: f.networkName ?? FOUND[f.way], post_id: f.post ?? undefined, post: f.postName ?? undefined, new_contacts: people, contacts_who_bought: bought }));
  return {
    days, posts_online: v.posts,
    totals: Object.fromEntries(v.totals.map((t) => [t.metric, { sum: t.sum, from_posts: t.posts }])),
    channels: v.channels.map((c) => ({
      channel: c.name, account: c.label, posts: c.posts, posts_with_numbers: c.counted, views: c.views, likes_comments_shares_saves: c.responses, responses_per_100_views: c.rate === null ? undefined : +c.rate.toFixed(1),
      followers: c.account?.now.find((n) => n.key === "followers")?.value, new_followers_in_this_time: c.account?.now.find((n) => n.key === "followers")?.change ?? undefined,
    })),
    what_works_in_90_days: v.works.ready ? Object.fromEntries(v.works.groups.map((g) => [g.title, g.items.map((i) => `${i.label}: ${percent(i.change)} (${i.posts} posts)`)])) : null,
    customers: customers.length ? customers : "The owner has not noted yet how customers found the business. They can do that in Contacts.",
    best_posts: sorted.slice(0, 5).map(about),
    weakest_posts: sorted.length >= 10 ? sorted.slice(-3).map(about) : [],
    learned_from_strong_posts: learned.length ? learned : undefined,
    note: sorted.length
      ? "Each post is compared with the usual result of its own channel. With few posts these are hints, not proof, so say how many posts stand behind a claim."
      : `There is too little to compare yet: a channel needs ${ENOUGH_POSTS} posts that have been online for two days, and the most in one channel is ${v.works.most}. Say so and do not claim that something works better.`,
  };
}

/** Examples for the writer: posts that did clearly better than usual, first from the networks it writes for. */
export function bestTexts(ctx: Ctx, networks: string[]): string[] {
  const good = compare(load(ctx)).scored.filter((s) => s.score >= 1.25).sort((a, b) => b.score - a.score);
  const here = good.filter((s) => networks.includes(s.row.network));
  return [...new Set((here.length ? here : good).map((s) => short(s.row.text, 500)))].slice(0, 3);
}
