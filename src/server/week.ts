import { postName } from "../shared/find.ts";
import type { Finding, Week } from "../shared/plan.ts";
import { hasNumbers, hasResponses, type Numbers, responses } from "../shared/results.ts";
import type { Ctx } from "./context.ts";
import { all } from "./db.ts";
import { findNetwork } from "./networks.ts";
import { channelKey, compare, groups, load, resultsView } from "./results.ts";
import { salesRows } from "./sales.ts";

const DAY = 86_400_000;
/** Below this, a difference is not worth a sentence. */
const CLEAR = 0.15;
const MOST = 4;

const percent = (change: number) => `${Math.abs(Math.round(change * 100))}%`;
const and = (list: string[]) => (list.length < 2 ? (list[0] ?? "") : `${list.slice(0, -1).join(", ")} and ${list.at(-1)}`);
const WORDS = { likes: ["like", "likes"], comments: ["comment", "comments"], shares: ["share", "shares"], saves: ["save", "saves"] } as const;
const counts = (n: Numbers) => and((Object.keys(WORDS) as (keyof typeof WORDS)[]).flatMap((m) => (n[m] ? [`${n[m]} ${WORDS[m][n[m] === 1 ? 0 : 1]}`] : [])));

const TIMES: Record<string, string> = { Morning: "in the morning", Midday: "at midday", Afternoon: "in the afternoon", Evening: "in the evening", Night: "at night" };
/** The labels of the page Metrics, as the beginning of a sentence. */
function about(group: string, label: string): string {
  if (group === "Day of the week") return `Posts on ${label}`;
  if (group === "Kind of post") return label === "Text only" ? "Posts with text only" : `Posts ${label.toLowerCase()}`;
  const [part, hours] = label.split(", ");
  return `Posts ${TIMES[part!]} (${hours})`;
}

/** What worked and what did not, counted by the app. No AI takes part in it. */
export function lookBack(ctx: Ctx): { findings: Finding[]; week: Week; thin: boolean } {
  const now = ctx.now();
  const rows = load(ctx);
  const { scored } = compare(rows);
  const good: Omit<Finding, "id" | "good">[] = [];
  const bad: typeof good = [];
  const say = (list: typeof good, text: string, postId: number | null = null) => list.push({ text, postId });
  const recent = <T extends { sentAt: number }>(list: T[], days: number) => list.filter((r) => r.sentAt > now - days * DAY);

  // Customers come first, because they are what all of this is for. Only counts: names and amounts stay out of it, since the AI reads this.
  const people = (n: number, one: string, more: string) => `${n} ${n === 1 ? one : more}`;
  for (const { found: f, people: added, bought } of salesRows(ctx, 90).filter((r) => r.found.way === "channel" && (r.bought > 0 || r.people > 0)).slice(0, 2)) {
    const did = [bought > 0 && `${people(bought, "customer", "customers")} who bought`, added > 0 && people(added, "new contact", "new contacts")].filter(Boolean).join(" and ");
    say(good, `${f.postName ? `“${f.postName}” on ${f.networkName}` : f.networkName} brought ${did} in the last 90 days.`, f.post);
  }

  // Everything of the last 90 days: which times, days and kinds of posts stand out.
  const patterns = groups(scored).flatMap((g) => g.items.map((i) => ({ ...i, text: about(g.title, i.label) }))).sort((a, b) => b.change - a.change);
  for (const p of patterns.filter((x) => x.change >= CLEAR).slice(0, 2)) say(good, `${p.text} got ${percent(p.change)} more responses than usual (${p.posts} posts).`);
  for (const p of patterns.filter((x) => x.change <= -CLEAR).slice(-2).reverse()) say(bad, `${p.text} got ${percent(p.change)} fewer responses than usual (${p.posts} posts).`);

  // Single posts of the last 30 days. A post that went to several channels is named once.
  const once = <T extends { row: { postId: number } }>(list: T[]) => [...new Map(list.toReversed().map((s) => [s.row.postId, s])).values()].reverse();
  const judged = scored.filter((s) => s.row.sentAt > now - 30 * DAY).sort((a, b) => b.ratio - a.ratio);
  const title = (r: { name: string; networkName: string }) => `“${r.name}” on ${r.networkName}`;
  for (const { row, ratio } of once(judged.filter((s) => s.ratio >= 1.25)).slice(0, 2)) say(good, `${title(row)} got ${ratio.toFixed(1)} times the usual responses of that channel: ${counts(row.result!.numbers)}.`, row.postId);
  for (const { row, ratio } of once(judged.filter((s) => s.ratio > 0 && s.ratio <= 0.6).reverse()).slice(0, 2)) say(bad, `${title(row)} got only ${percent(ratio)} of the usual responses of that channel.`, row.postId);

  // Channels with too few posts to compare: only what is certain.
  const compared = new Set(scored.map((s) => s.row.channel));
  const known = recent(rows, 30).filter((r) => r.result && hasResponses(r.result.numbers));
  const best = known.filter((r) => !compared.has(r.channel) && responses(r.result!.numbers) > 0).sort((a, b) => responses(b.result!.numbers) - responses(a.result!.numbers));
  for (const { row } of once(best.map((row) => ({ row }))).slice(0, 2)) say(good, `${title(row)} has ${counts(row.result!.numbers)} so far.`, row.postId);
  const silent = once(known.filter((r) => r.result!.at! - r.sentAt >= 2 * DAY && !responses(r.result!.numbers)).map((row) => ({ row })));
  if (silent.length) say(bad, `${title(silent[0]!.row)}${silent.length > 1 ? ` and ${silent.length - 1} more` : ""} got no response at all.`, silent[0]!.row.postId);

  for (const c of resultsView(ctx, 7, rows).channels) {
    const followers = c.account?.now.find((n) => n.key === "followers");
    if (!followers?.change || !followers.since) continue;
    const day = new Intl.DateTimeFormat("en", { day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(followers.since));
    say(followers.change > 0 ? good : bad, `${c.name} has ${Math.abs(followers.change)} ${followers.change > 0 ? "more" : "fewer"} ${Math.abs(followers.change) === 1 ? "follower" : "followers"} than on ${day}.`);
  }

  const stuck = all<{ id: number; title: string; text: string }>(
    ctx.db, "SELECT DISTINCT p.id, p.title, p.text FROM posts p JOIN post_targets t ON t.post_id = p.id WHERE t.status IN ('failed', 'missed') AND p.scheduled_at > ? ORDER BY p.id DESC", now - 14 * DAY,
  );
  if (stuck.length) say(bad, `${stuck.length === 1 ? `“${postName(stuck[0]!)}” did` : `${stuck.length} posts did`} not go out as planned.`, stuck[0]!.id);
  const used = new Set(recent(rows, 14).map((r) => r.channel));
  const quiet = all<{ id: number; network: string }>(ctx.db, "SELECT id, network FROM accounts WHERE created_at < ? ORDER BY id", now - 14 * DAY).filter((a) => !used.has(channelKey(a.network, a.id)));
  if (quiet.length) say(bad, `Nothing was posted on ${and([...new Set(quiet.map((a) => findNetwork(ctx, a.network)?.name ?? a.network))])} in the last two weeks.`);

  const last = recent(rows, 7);
  const posts = (list: typeof rows) => new Set(list.map((r) => r.postId)).size;
  const sum = (list: typeof rows, of: (n: Numbers) => number | undefined) => { const found = list.flatMap((r) => (r.result ? (of(r.result.numbers) ?? []) : [])); return found.length ? found.reduce((a, b) => a + b, 0) : null; };
  return {
    findings: [...good.slice(0, MOST).map((f, i) => ({ id: `g${i + 1}`, good: true, ...f })), ...bad.slice(0, MOST).map((f, i) => ({ id: `b${i + 1}`, good: false, ...f }))],
    week: { posts: posts(last), before: posts(rows.filter((r) => r.sentAt <= now - 7 * DAY && r.sentAt > now - 14 * DAY)), responses: sum(last, (n) => (hasResponses(n) ? responses(n) : undefined)), views: sum(last, (n) => (hasNumbers(n) ? n.views : undefined)) },
    thin: !scored.length,
  };
}
