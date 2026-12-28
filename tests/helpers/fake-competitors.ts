import { metaError } from "./fake-meta.ts";
import { type FakeServer, serve } from "./fake-services.ts";

export interface FakePublic { id: string; at: number; text: string; likes?: number; comments?: number; shares?: number; views?: number; video?: boolean }
const iso = (t: number) => new Date(t).toISOString();

/** What two networks and YouTube show about other businesses. Written from their documentation. */
export interface FakeNetworks {
  fetch: typeof fetch;
  log: string[];
  /** The sign-ins that Instagram takes. */
  keys: string[];
  instagram: Record<string, { followers: number; posts: FakePublic[]; profile?: { name?: string; biography?: string; website?: string } }>;
  /** Instagram tells nobody the words of a profile. */
  silent: boolean;
  bluesky: Record<string, { followers: number; posts: (FakePublic & { passedOn?: boolean })[]; shy?: boolean }>;
  youtube: Record<string, { id: string; followers?: number; posts: FakePublic[] }>;
  /** Answers one request in another way. */
  onRequest: (url: URL) => Response | undefined;
}
export function fakeNetworks(): FakeNetworks {
  const n: FakeNetworks = {
    log: [], keys: ["EAAinvented"], silent: false, instagram: {}, bluesky: {}, youtube: {}, onRequest: () => undefined,
    fetch: (async (input: string | URL, init: RequestInit = {}) => {
      const url = new URL(input), q = url.searchParams, auth = new Headers(init.headers).get("authorization");
      n.log.push(`${init.method ?? "GET"} ${url.host}${url.pathname}`);
      const special = n.onRequest(url);
      if (special) return special;
      if (url.host === "graph.facebook.com") {
        if (!n.keys.some((k) => auth === `Bearer ${k}`)) return metaError(190, "Invalid OAuth access token.");
        const fields = q.get("fields") ?? "";
        if (fields === "username") return Response.json({ id: "1", username: "cornerkitchen" });
        const name = /^business_discovery\.username\(([\w.]+)\)\{.*media\.limit\(30\)\{/.exec(fields)?.[1];
        if (!name) return metaError(100, "Tried accessing nonexisting field");
        if (n.silent && fields.includes("biography")) return metaError(100, "Tried accessing nonexisting field (biography)");
        const who = n.instagram[name];
        if (!who) return metaError(110, `The user with username: ${name} cannot be found.`);
        return Response.json({ business_discovery: { ...(fields.includes("biography") && who.profile), followers_count: who.followers, media_count: who.posts.length, media: { data: who.posts.toSorted((a, b) => b.at - a.at).slice(0, 30).map((p) => ({ id: p.id, caption: p.text || undefined, like_count: p.likes, comments_count: p.comments ?? 0, view_count: p.views, timestamp: iso(p.at).replace(".000Z", "+0000"), permalink: `https://www.instagram.com/p/${p.id}/`, media_type: p.video ? "VIDEO" : "IMAGE" })) }, id: "2" }, id: "1" });
      }
      if (url.host === "public.api.bsky.app") {
        const who = n.bluesky[q.get("actor") ?? ""];
        if (!who) return Response.json({ error: "InvalidRequest", message: "Profile not found" }, { status: 400 });
        if (url.pathname.endsWith("getProfile")) return Response.json({ did: "did:plc:x", handle: q.get("actor"), followersCount: who.followers, postsCount: who.posts.length, labels: who.shy ? [{ val: "!no-unauthenticated" }] : [] });
        return Response.json({ feed: who.posts.toSorted((a, b) => b.at - a.at).map((p) => ({ ...(p.passedOn && { reason: { $type: "app.bsky.feed.defs#reasonRepost" } }), post: { uri: `at://did:plc:x/app.bsky.feed.post/${p.id}`, record: { text: p.text, createdAt: iso(p.at) }, likeCount: p.likes ?? 0, replyCount: p.comments ?? 0, repostCount: p.shares ?? 0, quoteCount: 0, ...(p.video && { embed: { $type: "app.bsky.embed.video#view" } }) } })) });
      }
      if (url.host === "www.googleapis.com") {
        if (auth !== "Bearer ya29.invented") return Response.json({ error: { code: 401, message: "no" } }, { status: 401 });
        const part = url.pathname.split("/").pop();
        if (part === "channels" && q.get("mine")) return Response.json({ items: [{ id: "UCmine", snippet: { title: "Corner Kitchen" }, statistics: { subscriberCount: "10" } }] });
        const who = n.youtube[q.get("forHandle") ?? q.get("id") ?? ""] ?? Object.values(n.youtube).find((c) => c.id === q.get("id") || `UU${c.id}` === q.get("playlistId"));
        if (part === "channels") return Response.json(who ? { items: [{ id: who.id, statistics: { subscriberCount: String(who.followers ?? 0), hiddenSubscriberCount: who.followers === undefined, videoCount: String(who.posts.length) }, contentDetails: { relatedPlaylists: { uploads: `UU${who.id}` } } }] } : {});
        if (part === "playlistItems") return Response.json({ items: who!.posts.map((p) => ({ contentDetails: { videoId: p.id } })) });
        const ids = q.get("id")!.split(",");
        return Response.json({ items: Object.values(n.youtube).flatMap((c) => c.posts).filter((p) => ids.includes(p.id)).map((p) => ({ id: p.id, snippet: { title: p.text, publishedAt: iso(p.at) }, statistics: { viewCount: String(p.views ?? 0), likeCount: String(p.likes ?? 0), commentCount: String(p.comments ?? 0) } })) });
      }
      throw new Error(`Nobody pretends to be ${url.host}`);
    }) as typeof fetch,
  };
  return n;
}

/** The website of a competitor. Its pages can be changed while a test runs. */
export interface FakeWebsite extends FakeServer {
  pages: Record<string, string>;
  /** null: there is no such file. */
  robots: string | null;
  news: { title: string; at: number; text?: string }[];
  /** The people on its Mastodon. */
  people: Record<string, { followers: number; posts: FakePublic[] }>;
  /** The status that every page answers with. */
  status: number;
  visits: () => string[];
}
export async function fakeWebsite(): Promise<FakeWebsite> {
  const site = { pages: {} as Record<string, string>, robots: null as string | null, news: [] as FakeWebsite["news"], people: {} as FakeWebsite["people"], status: 200 };
  const server = await serve((req, res) => {
    const url = new URL(req.path, "http://x"), me = `http://${req.headers.host}`;
    const send = (status: number, type: string, body: string) => { res.writeHead(status, { "content-type": type }); res.end(body); };
    if (url.pathname === "/robots.txt") return site.robots === null ? send(404, "text/plain", "no") : send(200, "text/plain", site.robots);
    if (site.status !== 200) return send(site.status, "text/html", "<p>no</p>");
    if (url.pathname === "/feed/" && site.news.length) return send(200, "application/rss+xml", `<?xml version="1.0"?><rss version="2.0"><channel><title>News</title>${site.news.map((n) => `<item><title><![CDATA[${n.title}]]></title><link>${me}/news/${encodeURIComponent(n.title)}</link><pubDate>${new Date(n.at).toUTCString()}</pubDate><description>${(n.text ?? "").replaceAll("<", "&lt;")}</description></item>`).join("")}</channel></rss>`);
    if (url.pathname === "/api/v1/accounts/lookup") {
      const who = site.people[url.searchParams.get("acct") ?? ""];
      return who ? send(200, "application/json", JSON.stringify({ id: url.searchParams.get("acct"), followers_count: who.followers, statuses_count: who.posts.length })) : send(404, "application/json", `{"error":"Record not found"}`);
    }
    const toots = /^\/api\/v1\/accounts\/(\w+)\/statuses$/.exec(url.pathname)?.[1];
    if (toots) return send(200, "application/json", JSON.stringify(site.people[toots]!.posts.map((p) => ({ id: p.id, created_at: iso(p.at), content: `<p>${p.text}</p>`, url: `${me}/@${toots}/${p.id}`, favourites_count: p.likes ?? 0, replies_count: p.comments ?? 0, reblogs_count: p.shares ?? 0, media_attachments: [] }))));
    const page = site.pages[url.pathname];
    return page === undefined ? send(404, "text/html", "<p>Nothing here</p>") : send(200, "text/html", page.replaceAll("{me}", me));
  });
  return Object.assign(site, server, { visits: () => server.requests.map((r) => r.path) });
}
