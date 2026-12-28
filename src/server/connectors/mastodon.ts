import type { Limits } from "../../shared/types.ts";
import { chosen, names, words } from "./beside.ts";
import { base, filePart, safeHost } from "./http.ts";
import { type Connector, type ConnectorCtx, type Found, PublishError } from "./types.ts";

const auth = (ctx: ConnectorCtx) => ({ authorization: `Bearer ${ctx.creds.token}` });

const address = (ctx: ConnectorCtx, id: string) => `${base(ctx.creds.server!)}/api/v1/statuses/${encodeURIComponent(id)}`;

/** Mastodon and Pixelfed share one API. */
function mastodonApi(options: Pick<Connector, "network" | "name" | "description" | "guide" | "limits" | "measures"> & { example: string }): Connector {
  return {
    ...options,
    identity: ["label"],
    fields: [
      { key: "server", label: "Your server", type: "url", required: true, placeholder: options.example },
      { key: "token", label: "Access token", type: "secret", required: true },
    ],
    hosts: (creds) => safeHost(creds.server),

    async verify(ctx) {
      const site = base(ctx.creds.server!);
      const me = (await ctx.http(`${site}/api/v1/accounts/verify_credentials`, { headers: auth(ctx) })).json<{ acct: string }>();
      // Every server chooses its own limits, so ask instead of guessing.
      const info = await ctx.http(`${site}/api/v2/instance`, { headers: auth(ctx), accept: [404] }).then((r) => (r.status === 200 ? r.json() : null)).catch(() => null);
      const s = info?.configuration?.statuses;
      const limits: Partial<Limits> = {
        ...(Number.isInteger(s?.max_characters) && { text: s.max_characters }),
        ...(Number.isInteger(s?.max_media_attachments) && { media: s.max_media_attachments }),
        ...(Number.isInteger(s?.characters_reserved_per_url) && { linkLength: s.characters_reserved_per_url }),
      };
      return { label: `@${me.acct}@${new URL(site).host}`, limits };
    },

    async publish(ctx, post) {
      const site = base(ctx.creds.server!);
      const o = chosen(post);
      const warning = words(o, "warning"), language = words(o, "language"), answers = names(o, "poll");
      const ids: string[] = [];
      for (const m of post.media) {
        const form = new FormData();
        form.set("file", await filePart(m), m.name);
        if (m.alt) form.set("description", m.alt.slice(0, 1500));
        if (post.cover && m.mime.startsWith("video/")) form.set("thumbnail", await filePart(post.cover), post.cover.name);
        const up = await ctx.http(`${site}/api/v2/media`, { headers: auth(ctx), body: form, timeout: 180_000 });
        const { id } = up.json<{ id: string }>();
        // 202 means the server is still processing the file. Posting too early would fail.
        for (let i = 0, status = up.status; status === 202 || status === 206; i++) {
          if (i === 30) throw new PublishError("retry", "The server is still processing the media.");
          await ctx.sleep(2000);
          status = (await ctx.http(`${site}/api/v1/media/${id}`, { headers: auth(ctx) })).status;
        }
        ids.push(id);
      }
      const sent = (
        await ctx.http(`${site}/api/v1/statuses`, {
          headers: { ...auth(ctx), "idempotency-key": ctx.idempotencyKey },
          json: {
            status: post.text, ...(ids.length && { media_ids: ids }), visibility: words(o, "visibility") || "public", ...(warning && { spoiler_text: warning }), ...((warning || o.hidden) && { sensitive: true }), ...(language && { language: language.slice(0, 2) }),
            ...(answers.length && !ids.length && { poll: { options: answers, expires_in: Number(words(o, "pollHours") || 24) * 3600, multiple: o.pollMany === true } }),
          },
          commit: true,
          repeatable: options.network === "mastodon",
        })
      ).json<{ id: string; url?: string }>();
      return { id: sent.id, url: sent.url };
    },

    ways: ({ options: o }) => (names(o ?? {}, "poll").length ? { edit: { by: "no", note: `A change would delete the votes that the poll already has, so the app does not do it.` } } : {}),

    async edit(ctx, post, { text }) {
      const url = address(ctx, post.id);
      const now = await ctx.http(url, { headers: auth(ctx), accept: [403, 404, 410] });
      if (now.status === 403) throw new PublishError("fatal", `To change a post, ${options.name} needs a key that may also read: the permission read:statuses. Create a new key and connect again.`);
      if (now.status !== 200) return "gone";
      const old = now.json<{ media_attachments?: { id: string }[]; sensitive?: boolean; spoiler_text?: string; language?: string | null }>();
      // Mastodon removes everything that an edit does not name, so the pictures and the content warning are sent along.
      const keep = options.network === "mastodon" && { media_ids: (old.media_attachments ?? []).map((m) => m.id), sensitive: old.sensitive ?? false, spoiler_text: old.spoiler_text ?? "", ...(old.language && { language: old.language }) };
      const reply = await ctx.http(url, { method: "PUT", headers: auth(ctx), json: { status: text, ...keep }, accept: [404, 405] });
      // The post was there a moment ago, so it is the way to change it that the server does not know.
      if (reply.status !== 200) throw new PublishError("fatal", `This ${options.name} server is too old to change posts. Delete the post and publish it again.`);
      return "done";
    },

    async remove(ctx, post) {
      // Without delete_media the pictures stay on the server for another day.
      const reply = await ctx.http(`${address(ctx, post.id)}?delete_media=true`, { method: "DELETE", headers: auth(ctx), accept: [404, 410] });
      return reply.status === 200 ? "done" : "gone";
    },

    async numbers(ctx, [id]) {
      const url = address(ctx, id!);
      // Public posts need no key. A key without the right permission would even be turned away. Some servers want one all the same.
      let reply = await ctx.http(url, { accept: [301, 302, 401, 403, 404, 410] });
      if (reply.status !== 200) reply = await ctx.http(url, { headers: auth(ctx), accept: [403, 404, 410] });
      if (reply.status === 403) return [{ numbers: {}, note: `Your ${options.name} server shows the numbers only to a key with the permission read:statuses. Create a new key and connect again.` }];
      if (reply.status !== 200) return [{ numbers: {}, gone: true }];
      const s = reply.json<{ favourites_count?: number; replies_count?: number; reblogs_count?: number; quotes_count?: number }>();
      return [{ numbers: { likes: s.favourites_count, comments: s.replies_count, shares: s.reblogs_count === undefined ? undefined : s.reblogs_count + (s.quotes_count ?? 0), reposts: s.reblogs_count, quotes: s.quotes_count } }];
    },

    async account(ctx) {
      const reply = await ctx.http(`${base(ctx.creds.server!)}/api/v1/accounts/verify_credentials`, { headers: auth(ctx), accept: [403] });
      if (reply.status === 403) return { now: {}, note: `Your ${options.name} server shows the followers only to a key with the permission read:accounts. Create a new key and connect again.` };
      const me = reply.json<{ followers_count?: number; following_count?: number; statuses_count?: number }>();
      return { now: { followers: me.followers_count, following: me.following_count, posts: me.statuses_count } };
    },
  };
}

interface Toot { id: string; uri?: string; created_at?: string; content?: string; url?: string | null; account?: { acct?: string } }
const MOST = 40;

export const mastodon: Connector = { ...mastodonApi({
  network: "mastodon",
  name: "Mastodon",
  measures: { post: ["likes", "comments", "shares", "reposts", "quotes"], words: { likes: "Favourites", comments: "Replies", reposts: "Boosts" }, silent: "Mastodon does not count views." },
  description: "Posts to your account on any Mastodon server.",
  example: "https://mastodon.social",
  guide: [
    "On your Mastodon server, open Preferences, then Development, then New application.",
    "Give it a name. Keep the permissions read:accounts, read:search, read:statuses, write:media and write:statuses.",
    "Open the new application and copy Your access token.",
  ],
  limits: { text: 500, count: "graphemes", linkLength: 23, media: 4, mediaTypes: ["image/jpeg", "image/png", "image/webp", "image/gif", "video/mp4"], mediaSize: 16_000_000 },
}),
  /** Hashtags are open to everybody. Other words are found only with a key that may search, and only in posts whose writers allow it. */
  async search(ctx, phrases) {
    const site = base(ctx.creds.server!), out: Found[] = [];
    let may = true;
    for (const phrase of phrases) {
      const tag = encodeURIComponent(phrase.normalize("NFKD").replace(/[^\p{L}\p{N}]+/gu, "").toLowerCase());
      const tagged = (await ctx.http(`${site}/api/v1/timelines/tag/${tag}?limit=${MOST}`, { headers: auth(ctx) })).json<Toot[]>();
      let said: Toot[] = [];
      if (may) {
        const reply = await ctx.http(`${site}/api/v2/search?${new URLSearchParams({ q: `"${phrase.replaceAll('"', " ").trim()}"`, type: "statuses", limit: String(MOST) })}`, { headers: auth(ctx), accept: [403] });
        if (reply.status === 403) may = false;
        else said = reply.json<{ statuses?: Toot[] }>().statuses ?? [];
      }
      out.push({
        whole: tagged.length < MOST && said.length < MOST,
        posts: [...new Map([...tagged, ...said].map((t) => [t.uri ?? t.id, t])).entries()].map(([id, t]) => ({ id, at: Date.parse(t.created_at ?? ""), author: t.account?.acct ?? "", text: t.content ?? "", url: t.url ?? null, html: true })),
        ...(!may && { note: "Your Mastodon key may not search, so the app finds only hashtags there. Create a new key with the permission read:search and connect again." }),
      });
    }
    return out;
  },
};

export const pixelfed = mastodonApi({
  network: "pixelfed",
  name: "Pixelfed",
  measures: { post: ["likes", "comments", "shares"], silent: "Pixelfed does not count views." },
  description: "Shares photos on your account on any Pixelfed server.",
  example: "https://pixelfed.social",
  guide: [
    "On your Pixelfed server, open Settings, then Applications.",
    "Create a personal access token with the read and write permissions.",
    "Copy the token and paste it here.",
  ],
  limits: { text: 500, media: 4, mediaTypes: ["image/jpeg", "image/png", "image/webp"], mediaSize: 15_000_000, needsMedia: true },
});
