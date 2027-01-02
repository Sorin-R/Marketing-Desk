import { type FoundPosts, type Kind, type PostFilter, type PostState, STATES, statesOf } from "../shared/find.ts";
import { type Numbers, responses } from "../shared/results.ts";
import { utcToLocal } from "../shared/time.ts";
import type { PostStatus, TargetStatus } from "../shared/types.ts";
import { listAccounts } from "./accounts.ts";
import { type Ctx, getSettings } from "./context.ts";
import { all } from "./db.ts";
import { findNetwork } from "./networks.ts";
import { getPosts } from "./posts.ts";
import { channelKey } from "./results.ts";

interface Row {
  id: number; title: string; campaign: string; text: string; media: string; status: PostStatus; scheduled_at: number | null; updated_at: number;
  own_media: string | null; network: string | null; account_id: number | null; target_status: TargetStatus; sent_at: number | null; own_title: string | null; own_text: string | null; numbers: string | null; gone: number | null;
}

/** "café" is found by "cafe". */
const plain = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** Looks through all posts. Everything that depends on a channel is judged by the chosen channel alone. */
export function findPosts(ctx: Ctx, filter: PostFilter): FoundPosts {
  const { timezone } = getSettings(ctx);
  const rows = all<Row>(
    ctx.db,
    `SELECT p.id, p.title, p.campaign, p.text, p.media, p.status, p.scheduled_at, p.updated_at, t.network, t.account_id, t.status AS target_status, t.sent_at, t.title AS own_title, t.text AS own_text, t.media AS own_media, r.numbers, r.gone
     FROM posts p LEFT JOIN post_targets t ON t.post_id = p.id LEFT JOIN results r ON r.target_id = t.id ORDER BY p.id DESC, t.id`,
  );
  const videos = new Set(all<{ id: number }>(ctx.db, "SELECT id FROM media WHERE mime LIKE 'video/%'").map((m) => m.id));
  const words = plain(filter.q ?? "").split(/\s+/).filter(Boolean);
  const kindOf = (media: string): Kind => { const ids = JSON.parse(media) as number[]; return ids.some((id) => videos.has(id)) ? "video" : ids.length ? "picture" : "text"; };

  const found: { id: number; at: number; states: PostState[]; responses: number; views: number }[] = [];
  for (const list of Map.groupBy(rows, (r) => r.id).values()) {
    const p = list[0]!;
    const targets = list.filter((r) => r.network !== null && (!filter.channel || channelKey(r.network, r.account_id) === filter.channel));
    if (filter.channel && !targets.length) continue;
    if (filter.campaign && p.campaign !== filter.campaign) continue;
    if (filter.kind && !(targets.length ? targets : [p]).some((t) => kindOf(t.own_media ?? p.media) === filter.kind)) continue;
    if (words.length) {
      const text = plain([p.title, p.text, p.campaign, ...targets.flatMap((t) => [t.own_title ?? "", t.own_text ?? ""])].join(" "));
      if (!words.every((w) => text.includes(w))) continue;
    }
    // The day it went out, or is planned for. Without one, the day of the last change.
    const sent = targets.flatMap((t) => t.sent_at ?? []);
    const at = sent.length ? Math.min(...sent) : (p.scheduled_at ?? p.updated_at);
    if (filter.from || filter.to) {
      const day = utcToLocal(at, timezone).slice(0, 10);
      if ((filter.from && day < filter.from) || (filter.to && day > filter.to)) continue;
    }
    const numbers = targets.map((t) => (t.numbers ? (JSON.parse(t.numbers) as Numbers) : {}));
    found.push({
      id: p.id, at, states: statesOf(p.status, targets.map((t) => ({ status: t.target_status, gone: !!t.gone }))),
      responses: numbers.reduce((sum, n) => sum + responses(n), 0), views: numbers.reduce((sum, n) => sum + (n.views ?? 0), 0),
    });
  }

  const fits = filter.state ? found.filter((p) => p.states.includes(filter.state!)) : found;
  const first = (p: (typeof found)[number]) => (filter.sort === "responses" ? p.responses : filter.sort === "views" ? p.views : 0);
  fits.sort((a, b) => first(b) - first(a) || (b.at - a.at || b.id - a.id) * (filter.sort === "old" ? -1 : 1));

  const accounts = listAccounts(ctx);
  const labels = new Map(accounts.map((a) => [channelKey(a.network, a.id), a.label]));
  const channels = new Map([...accounts.map((a) => [channelKey(a.network, a.id), a.network] as const), ...rows.flatMap((r) => (r.network === null ? [] : [[channelKey(r.network, r.account_id), r.network] as const]))]);
  return {
    posts: getPosts(ctx, fits.slice(0, filter.limit ?? 20).map((p) => p.id)), total: fits.length,
    states: { all: found.length, ...(Object.fromEntries(STATES.map((s) => [s, found.filter((p) => p.states.includes(s)).length])) as Record<PostState, number>) },
    channels: [...channels].map(([key, network]) => ({ key, name: findNetwork(ctx, network)?.name ?? network, label: labels.get(key) ?? null })).sort((a, b) => a.name.localeCompare(b.name) || (a.label ?? "").localeCompare(b.label ?? "")),
    campaigns: [...new Set(rows.map((r) => r.campaign).filter(Boolean))].sort((a, b) => a.localeCompare(b)),
  };
}
