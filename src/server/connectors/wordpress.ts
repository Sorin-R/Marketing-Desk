import { withoutMark } from "../../shared/links.ts";
import { base, type HttpOptions, safeHost } from "./http.ts";
import { chosen, names, words } from "./beside.ts";
import { type Changed, type Connector, type ConnectorCtx, type MediaFile, PublishError } from "./types.ts";

/** After this time the owner may have tidied up the media library. */
const MEDIA_KEPT = 20 * 3_600_000;

const escape = (s: string) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");

function inline(text: string): string {
  // Links are taken out first, so that bold and italic marks inside an address are left alone.
  const links: string[] = [];
  const keep = (html: string) => `\u0000${links.push(html) - 1}\u0000`;
  const marked = text
    .replace(/\[([^\]]{1,1000})\]\((https?:\/\/[^\s)]+)\)/g, (_, label: string, url: string) => keep(`<a href="${escape(url)}">${escape(label)}</a>`))
    .replace(/https?:\/\/[^\s<>"]+[^\s<>".,;:!?)]/g, (url) => keep(`<a href="${escape(url)}">${escape(withoutMark(url))}</a>`));
  return escape(marked)
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[\s(])\*(?!\s)(.{1,2000}?)\*(?=[\s).,;:!?]|$)/g, "$1<em>$2</em>")
    .replace(/\u0000(\d+)\u0000/g, (_, i: string) => links[+i]!);
}

/** Headings, lists, links, bold and italic. Anything else stays text, so no HTML can slip in. */
export function toHtml(text: string): string {
  return text
    .replace(/\u0000/g, "")
    .replace(/\r\n/g, "\n")
    .trim()
    .split(/\n{2,}/)
    .map((block) => {
      const lines = block.split("\n");
      const heading = /^(#{1,4})\s+(.+)$/.exec(lines[0]!);
      if (heading && lines.length === 1) return `<h${Math.max(2, heading[1]!.length)}>${inline(heading[2]!)}</h${Math.max(2, heading[1]!.length)}>`;
      if (lines.every((l) => /^\s*[-*•]\s+/.test(l))) return `<ul>${lines.map((l) => `<li>${inline(l.replace(/^\s*[-*•]\s+/, ""))}</li>`).join("")}</ul>`;
      if (lines.every((l) => /^\s*\d+[.)]\s+/.test(l))) return `<ol>${lines.map((l) => `<li>${inline(l.replace(/^\s*\d+[.)]\s+/, ""))}</li>`).join("")}</ol>`;
      return `<p>${lines.map(inline).join("<br>")}</p>`;
    })
    .join("\n");
}

function wp(ctx: ConnectorCtx, route: string, options: HttpOptions = {}) {
  const login = Buffer.from(`${ctx.creds.user!.trim()}:${ctx.creds.password!.trim()}`).toString("base64");
  // This form of the address also works on sites that never switched on "pretty" links.
  const [path, query] = route.split("?");
  return ctx.http(`${base(ctx.creds.site!)}/?rest_route=/wp/v2${path}${query ? `&${query}` : ""}`, { ...options, headers: { authorization: `Basic ${login}`, ...options.headers } });
}

/** WordPress knows tags by their numbers. One that the website does not have yet is made. */
async function tagNumbers(ctx: ConnectorCtx, tags: string[]): Promise<number[]> {
  const plain = (s: string) => s.replace(/&amp;/g, "&").replace(/&#0?39;|&#8217;/g, "'").toLowerCase();
  const found: number[] = [];
  for (const name of tags) {
    const list = (await wp(ctx, `/tags?search=${encodeURIComponent(name)}&per_page=100`)).json<{ id: number; name: string }[]>();
    const old = list.find((t) => plain(t.name) === plain(name));
    if (old) {
      found.push(old.id);
      continue;
    }
    const reply = await wp(ctx, "/tags", { json: { name }, accept: [400, 401, 403] });
    const made = reply.json<{ id?: number; code?: string; data?: { term_id?: number } }>();
    const id = made.id ?? made.data?.term_id;
    if (!id) throw new PublishError("fatal", `This WordPress user may not make the new tag “${name}”. Leave it out, or use an editor or administrator.`);
    found.push(id);
  }
  return found;
}

export const wordpress: Connector = {
  network: "wordpress",
  name: "WordPress",
  description: "Publishes articles on your own WordPress website.",
  identity: ["site", "user"],
  fields: [
    { key: "site", label: "Website address", type: "url", required: true, placeholder: "https://yourshop.com" },
    { key: "user", label: "WordPress user name", type: "text", required: true },
    { key: "password", label: "Application password", type: "secret", required: true, placeholder: "xxxx xxxx xxxx xxxx xxxx xxxx", help: "Not your normal password." },
  ],
  guide: [
    "In your WordPress dashboard, open Users, then Profile.",
    "Scroll to Application Passwords, type a name such as Marketing, and press Add.",
    "Copy the password shown and paste it here. The website must use https.",
  ],
  limits: { text: 100_000, media: 20, mediaTypes: ["image/jpeg", "image/png", "image/webp", "image/gif", "video/mp4"], mediaSize: 50_000_000, needsTitle: true },
  hosts: (creds) => safeHost(creds.site),

  async verify(ctx) {
    const me = (await wp(ctx, "/users/me?context=edit")).json<{ name: string; capabilities?: Record<string, boolean> }>();
    if (me.capabilities && !me.capabilities.publish_posts) throw new PublishError("fatal", "This WordPress user may not publish posts. Use an author, editor or administrator.");
    return { label: `${new URL(base(ctx.creds.site!)).host} · ${me.name}` };
  },

  async publish(ctx, post) {
    // Files that got there in an earlier try are used again. Otherwise the media library fills up with copies.
    const kept = (ctx.state.media ??= {}) as Record<string, { id: number; url: string; alt: string; at: number }>;
    const o = chosen(post);
    const put = async (m: MediaFile): Promise<{ id: number; url: string; alt: string; mime: string }> => {
      let file = kept[m.mark];
      if (!file || ctx.now() - file.at > MEDIA_KEPT) {
        const up = await wp(ctx, "/media", {
          method: "POST",
          headers: { "content-type": m.mime, "content-disposition": `attachment; filename="${m.name.replace(/[^\w.-]+/g, "-")}"` },
          body: new Uint8Array(await m.read()),
          timeout: 180_000,
        });
        const { id, source_url: url } = up.json<{ id: number; source_url: string }>();
        file = kept[m.mark] = { id, url, alt: "", at: ctx.now() };
        ctx.saveState();
      }
      if (m.alt !== file.alt) {
        await wp(ctx, `/media/${file.id}`, { json: { alt_text: m.alt } });
        file.alt = m.alt;
        ctx.saveState();
      }
      return { id: file.id, url: file.url, alt: m.alt, mime: m.mime };
    };
    const uploaded = [];
    for (const m of post.media) uploaded.push(await put(m));
    // The owner's own cover, or else the first picture, becomes the article's main image. The others follow the text.
    const cover = post.cover ? await put(post.cover) : uploaded.find((u) => u.mime.startsWith("image/"));
    const excerpt = words(o, "excerpt"), slug = words(o, "slug"), categories = names(o, "categories").map(Number).filter(Number.isInteger), tags = await tagNumbers(ctx, names(o, "tags"));
    const rest = uploaded.filter((u) => u !== cover).map((u) =>
      u.mime.startsWith("video/") ? `<figure><video controls src="${escape(u.url)}"></video></figure>` : `<figure><img src="${escape(u.url)}" alt="${escape(u.alt)}"></figure>`,
    );
    const sent = (
      await wp(ctx, "/posts", {
        json: { title: post.title, content: [toHtml(post.text), ...rest].join("\n"), status: "publish", ...(cover && { featured_media: cover.id }),
          ...(excerpt && { excerpt }), ...(slug && { slug }), ...(categories.length && { categories }), ...(tags.length && { tags }), ...(o.comments !== undefined && { comment_status: o.comments ? "open" : "closed" }), ...(o.sticky && { sticky: true }),
        },
        commit: true,
      })
    ).json<{ id: number; link: string }>();
    return { id: String(sent.id), url: sent.link };
  },

  async choices(ctx, what) {
    if (what !== "categories") return [];
    return (await wp(ctx, "/categories?per_page=100&orderby=count&order=desc")).json<{ id: number; name: string }[]>().map((c) => ({ value: String(c.id), label: c.name.replace(/&amp;/g, "&").replace(/&#8217;/g, "’") }));
  },

  ways: () => ({ remove: { by: "app", note: "WordPress moves it to its trash. You can bring it back from there, usually for 30 days." } }),

  async edit(ctx, post, next): Promise<Changed> {
    const route = `/posts/${encodeURIComponent(post.id)}`;
    const found = await wp(ctx, `${route}?context=edit`, { accept: [404] });
    const old = found.status === 200 ? found.json<{ status: string; content: { raw: string } }>() : null;
    if (!old || old.status === "trash") return "gone";
    const now = old.content.raw.replace(/\r\n/g, "\n").replace(/<br ?\/>/g, "<br>").trimEnd();
    // Pictures after the text stay. If anything else is there, the owner wrote it in WordPress.
    const pictures = (text: string) => {
      const html = toHtml(text);
      const rest = now.startsWith(html) ? now.slice(html.length) : null;
      return rest !== null && /^(?:\n<figure>.*?<\/figure>)*$/s.test(rest) ? rest : null;
    };
    // The new text is there already when an earlier answer got lost.
    const rest = pictures(next.text) ?? pictures(post.text);
    if (rest === null) throw new PublishError("fatal", "This article was changed in WordPress itself. Change it there, so that nothing gets lost.");
    await wp(ctx, route, { json: { title: next.title, content: toHtml(next.text) + rest } });
    return "done";
  },

  async remove(ctx, post): Promise<Changed> {
    const reply = await wp(ctx, `/posts/${encodeURIComponent(post.id)}`, { method: "DELETE", accept: [404, 410, 501] });
    if (reply.status === 501) throw new PublishError("fatal", "The trash is switched off on this website, so the article could not be brought back. Delete it in WordPress itself.");
    return reply.status === 200 ? "done" : "gone";
  },

  async numbers(ctx, [id]) {
    const total = (await wp(ctx, `/comments?post=${encodeURIComponent(id!)}&per_page=1`)).headers.get("x-wp-total");
    return [{ numbers: total === null ? {} : { comments: Number(total) } }];
  },
  measures: { post: ["comments"], silent: "WordPress itself counts no views. For those, look at the statistics of your website." },

  async account(ctx) {
    const total = async (what: string) => { const n = (await wp(ctx, `/${what}?per_page=1`)).headers.get("x-wp-total"); return n === null ? undefined : Number(n); };
    return { now: { posts: await total("posts"), comments: await total("comments") } };
  },
};
