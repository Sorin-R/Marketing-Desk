import { filePart, type HttpReply } from "./http.ts";
import { chosen } from "./beside.ts";
import { type Connector, PublishError, reactionNumbers } from "./types.ts";

/** Discord's sign for a message that makes no sound. */
const QUIET = 4096;

function webhook(value: string | undefined): string {
  const m = /^https:\/\/(?:(?:ptb|canary)\.)?discord(?:app)?\.com\/api\/(?:v\d+\/)?webhooks\/(\d+)\/([\w-]+)\/?$/.exec(value?.trim() ?? "");
  if (!m) throw new PublishError("fatal", "This is not a Discord webhook address. It starts with https://discord.com/api/webhooks/");
  return `https://discord.com/api/v10/webhooks/${m[1]}/${m[2]}`;
}

/** 10015: the webhook itself is gone, which says nothing about the post. */
function isGone(reply: HttpReply): boolean {
  if (reply.status !== 404) return false;
  if (reply.json<{ code?: number }>().code === 10015) throw new PublishError("fatal", "This webhook was deleted in Discord. Create a new one and connect again.");
  return true;
}
const address = (hook: string | undefined, id: string) => `${webhook(hook)}/messages/${encodeURIComponent(id)}`;

export const discord: Connector = {
  network: "discord",
  name: "Discord",
  description: "Posts to one channel of your Discord server.",
  identity: ["webhook"],
  fields: [{ key: "webhook", label: "Webhook address", type: "secret", required: true, placeholder: "https://discord.com/api/webhooks/..." }],
  guide: [
    "In Discord, open the settings of the channel you want to post to.",
    "Choose Integrations, then Webhooks, then New Webhook. Give it your business name and logo.",
    "Press Copy Webhook URL and paste it here.",
  ],
  limits: { text: 2000, media: 10, mediaTypes: ["image/jpeg", "image/png", "image/webp", "image/gif", "video/mp4"], mediaSize: 10_000_000 },
  hosts: () => ["discord.com"],

  async verify(ctx) {
    const hook = (await ctx.http(webhook(ctx.creds.webhook))).json<{ name?: string }>();
    return { label: hook.name ?? "Discord webhook" };
  },

  async publish(ctx, post) {
    const hook = webhook(ctx.creds.webhook);
    const { guild_id: guild } = (await ctx.http(hook)).json<{ guild_id?: string }>();
    // Without this, a post that contains "@everyone" would notify the whole server.
    const payload = { ...(chosen(post).quiet && { flags: QUIET }), content: post.text, allowed_mentions: { parse: [] }, attachments: post.media.map((m, i) => ({ id: i, description: m.alt.slice(0, 1024) || undefined })) };
    let body: { json: unknown } | { body: FormData } = { json: payload };
    if (post.media.length) {
      const form = new FormData();
      form.set("payload_json", JSON.stringify(payload));
      for (const [i, m] of post.media.entries()) form.set(`files[${i}]`, await filePart(m), m.name);
      body = { body: form };
    }
    const sent = (await ctx.http(`${hook}?wait=true`, { ...body, commit: true, timeout: 180_000 })).json<{ id: string; channel_id: string }>();
    return { id: sent.id, url: guild ? `https://discord.com/channels/${guild}/${sent.channel_id}/${sent.id}` : undefined };
  },

  async numbers(ctx, [id]) {
    const reply = await ctx.http(address(ctx.creds.webhook, id!), { accept: [404] });
    if (isGone(reply)) return [{ numbers: {}, gone: true }];
    const { reactions = [] } = reply.json<{ reactions?: { count: number; emoji?: { id?: string | null; name?: string | null } }[] }>();
    return [{ numbers: reactionNumbers(reactions.map((r) => [r.emoji?.id ? `:${r.emoji.name}:` : r.emoji?.name, r.count])) }];
  },
  measures: { post: ["likes"], words: { likes: "Reactions" }, silent: "Discord tells a webhook only the reactions. It has no views, and members would need a bot." },

  async edit(ctx, post, { text }) {
    // "attachments" is left out on purpose: Discord then keeps the files as they are.
    const reply = await ctx.http(address(ctx.creds.webhook, post.id), { method: "PATCH", json: { content: text, allowed_mentions: { parse: [] } }, accept: [404] });
    return isGone(reply) ? "gone" : "done";
  },

  async remove(ctx, post) {
    return isGone(await ctx.http(address(ctx.creds.webhook, post.id), { method: "DELETE", accept: [404] })) ? "gone" : "done";
  },
};
