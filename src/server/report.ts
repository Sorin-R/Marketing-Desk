/** The numbers of the Metrics page as files to download: one channel, all of them, or the customers. */
import { COMMON, type ChannelResult, isPart, METRICS, type Metric, type MetricsView, responseRate, responses, hasResponses, type ResultRow, sumUp } from "../shared/results.ts";
import { FOUND } from "../shared/sales.ts";
import { utcToLocal } from "../shared/time.ts";
import { getBrain } from "./brain.ts";
import { type Ctx, getSettings, UserError } from "./context.ts";
import { metricsView } from "./results.ts";
import { currencyOf, salesView } from "./sales.ts";
import type { Cell, Sheet } from "./sheets.ts";

export interface Report { /** Without the ending. */ file: string; sheets: Sheet[]; /** The table that goes into a CSV file, which has only one. */ main: Sheet }

const plain = (s: string) => s.normalize("NFKD").replace(/[^\w]+/g, "-").replace(/^-+|-+$/g, "").toLowerCase().slice(0, 40);
const change = (now: number | null, before: number | null): Cell => (now === null || !before ? null : (now / before - 1) * 100);
const channelName = (c: Pick<ChannelResult, "name" | "label">) => (c.label ? `${c.name}: ${c.label}` : c.name);

function overview(ctx: Ctx, v: MetricsView, rows: ResultRow[], channel: ChannelResult | null): Sheet {
  const now = sumUp(rows), old = channel ? v.beforeOf[channel.key] : v.before;
  const line = (name: string, value: number | null, before: number | null | undefined): Cell[] => [name, value, before ?? null, change(value, before ?? null)];
  const totals = COMMON.flatMap((m) => { const known = rows.flatMap((r) => r.result?.numbers[m] ?? []); return known.length && m !== "views" ? [[METRICS[m].name, known.reduce((a, b) => a + b, 0), null, null] as Cell[]] : []; });
  const followers = (channel ? [channel] : v.channels).flatMap((c) => c.account?.now.filter((n) => n.key === "followers") ?? []);
  return {
    name: "Overview", head: ["", `Last ${v.days} days`, `The ${v.days} days before`, "Change in %"],
    rows: [
      ["Business", getBrain(ctx).name || null], ["Channel", channel ? channelName(channel) : "All channels"], ["Until", { day: v.today }], [null],
      line("Posts published", now.posts, old?.posts), line("Views", now.views, old?.views), line("Responses", now.responses, old?.responses), line("Responses for every 100 views", now.rate, old?.rate),
      ...totals,
      ...(followers.length ? [["Followers now", followers.reduce((a, f) => a + f.value, 0)] as Cell[]] : []),
      [null], ["Responses are likes, comments, shares and saves together."], ["An empty field means that the network does not tell the number."],
    ],
  };
}

const posts = (v: MetricsView, rows: ResultRow[]): Sheet => {
  const known = (Object.keys(METRICS) as Metric[]).filter((m) => rows.some((r) => r.result?.numbers[m] !== undefined));
  const names = new Map(v.channels.flatMap((c) => (new Set(rows.map((r) => r.channel)).size === 1 && c.key === rows[0]?.channel ? c.metrics.map((m) => [m.key, m.name] as const) : [])));
  return {
    name: "Posts", head: ["Published", "Network", "Account", "Post", "Kind", ...known.map((m) => names.get(m) ?? METRICS[m].name), "Responses", "Responses for every 100 views", "Next to usual in %", "Link"],
    rows: rows.map((r) => {
      const n = r.result?.numbers ?? {};
      return [{ time: r.sentLocal }, r.networkName, r.accountLabel, r.name, r.kind, ...known.map((m) => n[m] ?? null), hasResponses(n) ? responses(n) : null, responseRate(n), r.compared === null ? null : r.compared * 100, r.url ? { link: r.url } : null];
    }),
  };
};

const channels = (v: MetricsView): Sheet => ({
  name: "Channels", head: ["Network", "Account", "Posts", "Views", "Responses", "Responses for each post", "Responses for every 100 views", "Followers", "Followers gained"],
  rows: v.channels.map((c) => { const f = c.account?.now.find((n) => n.key === "followers"); return [c.name, c.label, c.posts, c.views, c.counted ? c.responses : null, c.counted ? c.responses / c.counted : null, c.rate, f?.value ?? null, f?.change ?? null]; }),
});

/** Only days on which something was published. The numbers are those of the posts of that day. */
const days = (rows: ResultRow[]): Sheet => ({
  name: "By day", head: ["Day", "Network", "Account", "Posts", "Views", "Responses"],
  rows: [...Map.groupBy(rows, (r) => `${r.sentLocal.slice(0, 10)} ${r.channel}`).values()].map((list) => { const s = sumUp(list), r = list[0]!; return [{ day: r.sentLocal.slice(0, 10) }, r.networkName, r.accountLabel, s.posts, s.views, s.responses]; }),
});

function followers(v: MetricsView, only: ChannelResult[]): Sheet {
  const with_ = only.filter((c) => v.followers[c.key]?.length);
  const all = [...new Set(with_.flatMap((c) => v.followers[c.key]!.map((f) => f.day)))].sort();
  const at = new Map(with_.map((c) => [c.key, new Map(v.followers[c.key]!.map((f) => [f.day, f.value]))]));
  return { name: "Followers", head: ["Day", ...with_.map(channelName)], rows: all.map((day) => [{ day }, ...with_.map((c) => at.get(c.key)!.get(day) ?? null)]) };
}

const numbers = (list: ChannelResult[]): Sheet => ({
  name: "All numbers", head: ["Channel", "Number", "For each post", "All together", "Known for how many posts", "What it means"],
  rows: list.flatMap((c) => c.metrics.map((m): Cell[] => [channelName(c), isPart(m.key) ? `   ${m.name}` : m.name, m.average, m.sum, m.posts, `${m.help}${m.unit === "seconds" ? " In seconds." : m.unit === "percent" ? " In percent." : ""}`])),
});
const account = (list: ChannelResult[]): Sheet => ({
  name: "Whole channel, 28 days", head: ["Channel", "Number", "Value", "What it means"],
  rows: list.flatMap((c) => (c.account?.recent ?? []).map((n): Cell[] => [channelName(c), n.name, n.value, `${n.help}${n.unit === "seconds" ? " In seconds." : n.unit === "percent" ? " In percent." : ""}`])),
});

/** channel: its key, or null for all of them together. */
export function metricsReport(ctx: Ctx, period: number, channel: string | null): Report {
  const v = metricsView(ctx, period);
  const one = channel === null ? null : (v.channels.find((c) => c.key === channel) ?? null);
  if (channel !== null && !one) throw new UserError("There are no numbers of this channel in this time.", 404);
  const rows = one ? v.rows.filter((r) => r.channel === one.key) : v.rows, list = one ? [one] : v.channels;
  const main = posts(v, rows);
  const sheets = [overview(ctx, v, rows, one), ...(one ? [] : [channels(v)]), main, days(rows), followers(v, list), numbers(list), account(list)];
  return { file: ["metrics", one ? plain(channelName(one)) : "all-channels", v.today, `last-${period}-days`].join("-"), main, sheets: sheets.filter((s) => s.rows.length > 0 || s === main) };
}

export function customersReport(ctx: Ctx, period: number): Report {
  const v = salesView(ctx, period);
  const main: Sheet = {
    name: "Customers", head: ["They found you through", "Post", "Published", "New people", "People who bought", `Sales in ${currencyOf(ctx)}`],
    rows: [...v.rows.map(({ found: f, sentLocal, people, bought, amount }): Cell[] => [f.networkName ?? FOUND[f.way], f.postName, sentLocal ? { time: sentLocal } : null, people, bought, amount === null ? null : amount / 100]), ...(v.unknown ? [["Not noted", null, null, v.unknown, null, null] as Cell[]] : [])],
  };
  return { file: `customers-${utcToLocal(ctx.now(), getSettings(ctx).timezone).slice(0, 10)}-last-${period}-days`, main, sheets: [main] };
}
