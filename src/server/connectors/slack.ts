import { type HttpOptions } from "./http.ts";
import { type Changed, type Connector, type ConnectorCtx, PublishError, reactionNumbers } from "./types.ts";

const ERRORS: Record<string, string> = {
  invalid_auth: "Slack does not accept the token. Copy it again.",
  not_authed: "Slack does not accept the token. Copy it again.",
  token_revoked: "The Slack token was cancelled. Create a new one.",
  account_inactive: "The Slack token was cancelled. Create a new one.",
  channel_not_found: "Slack cannot find the channel. Check the channel ID.",
  not_in_channel: "Invite the app to the channel first: type /invite and the app's name in the channel.",
  is_archived: "This Slack channel is archived.",
  missing_scope: "The Slack app needs more permissions: chat:write and files:write. Add them, then install the app again.",
  cant_update_message: "Slack lets the app change only its own posts, and this one belongs to somebody else. Was the app created anew since then?",
  cant_delete_message: "Slack lets the app delete only its own posts, and this one belongs to somebody else. Was the app created anew since then?",
  edit_window_closed: "Your Slack workspace does not allow changes to a post this long after it was sent.",
  is_inactive: "This Slack channel is archived.",
};
/** An answer from Slack that says no, with Slack's own name for the reason. */
class SlackError extends PublishError {
  code: string;
  constructor(code: string) {
    super("fatal", ERRORS[code] ?? `Slack said: ${code}`);
    this.code = code;
  }
}
const isCode = (e: unknown, ...codes: string[]) => e instanceof SlackError && codes.includes(e.code);

async function slack<T>(ctx: ConnectorCtx, method: string, options: HttpOptions = {}): Promise<T> {
  const reply = await ctx.http(`https://slack.com/api/${method}`, { ...options, headers: { authorization: `Bearer ${ctx.creds.token}`, ...options.headers } });
  const body = reply.json<{ ok: boolean; error?: string } & T>();
  if (!body.ok) {
    const code = body.error ?? "unknown";
    if (code === "ratelimited") throw new PublishError("retry", "Slack asks to slow down.");
    throw new SlackError(code);
  }
  return body;
}

/** For a post with files, Slack tells the number of each file, not of the message. */
const isMessage = (id: string) => /^\d+\.\d+$/.test(id);
const filesOf = (ctx: ConnectorCtx, id: string) => (isMessage(id) ? [] : ((ctx.state.files as string[] | undefined) ?? [id]));

/** Finds the message of a post. null when all its files are gone. */
async function findMessage(ctx: ConnectorCtx, id: string): Promise<string | null> {
  if (isMessage(id)) return id;
  for (const file of filesOf(ctx, id)) {
    type Shares = Record<string, { ts: string }[]>;
    const about = await slack<{ file: { shares?: { public?: Shares; private?: Shares } } }>(ctx, `files.info?file=${encodeURIComponent(file)}`).catch((e: unknown) => {
      if (isCode(e, "file_not_found", "file_deleted")) return null;
      if (isCode(e, "missing_scope")) throw new PublishError("fatal", "To find a post with pictures again, the Slack app needs the bot scope files:read. Add it at api.slack.com/apps, install the app again, then try once more.");
      throw e;
    });
    if (!about) continue;
    const ts = [about.file.shares?.public, about.file.shares?.private].flatMap((s) => s?.[ctx.creds.channel!] ?? [])[0]?.ts;
    if (ts) return ts;
  }
  return null;
}

/** Slack treats these three characters as formatting, which also prevents accidental @channel alerts. */
const escape = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

export const slackConnector: Connector = {
  network: "slack",
  name: "Slack",
  description: "Posts to one channel of your Slack workspace.",
  identity: ["label"],
  fields: [
    { key: "token", label: "Bot token", type: "secret", required: true, placeholder: "xoxb-..." },
    { key: "channel", label: "Channel ID", type: "text", required: true, placeholder: "C0123456789", help: "Open the channel, click its name, and scroll to the bottom." },
  ],
  guide: [
    "Open api.slack.com/apps, press Create New App, then From scratch.",
    "In OAuth & Permissions, add the bot scopes chat:write, files:write, files:read, reactions:read and channels:read.",
    "Press Install to Workspace and copy the Bot User OAuth Token.",
    "In Slack, open the channel and type /invite followed by the app's name.",
  ],
  limits: { text: 4000, media: 10, mediaTypes: ["image/jpeg", "image/png", "image/webp", "image/gif", "video/mp4"], mediaSize: 50_000_000 },
  hosts: () => ["slack.com", "files.slack.com"],

  async verify(ctx) {
    const me = await slack<{ team: string }>(ctx, "auth.test", { method: "POST" });
    return { label: `${me.team} · ${ctx.creds.channel}` };
  },

  async publish(ctx, post) {
    const channel = ctx.creds.channel!;
    if (!post.media.length) {
      const sent = await slack<{ ts: string; channel: string }>(ctx, "chat.postMessage", { json: { channel, text: escape(post.text) }, commit: true });
      const link = await slack<{ permalink: string }>(ctx, `chat.getPermalink?channel=${encodeURIComponent(sent.channel)}&message_ts=${encodeURIComponent(sent.ts)}`).catch(() => null);
      return { id: sent.ts, url: link?.permalink };
    }
    const files: { id: string; title: string }[] = [];
    for (const m of post.media) {
      const query = new URLSearchParams({ filename: m.name, length: String(m.size), ...(m.alt && { alt_txt: m.alt.slice(0, 1000) }) });
      const place = await slack<{ upload_url: string; file_id: string }>(ctx, `files.getUploadURLExternal?${query}`);
      await ctx.http(place.upload_url, { method: "POST", body: new Uint8Array(await m.read()), headers: { "content-type": "application/octet-stream" }, timeout: 180_000 });
      files.push({ id: place.file_id, title: m.alt || m.name });
    }
    const done = await slack<{ files: { id: string; permalink?: string }[] }>(ctx, "files.completeUploadExternal", {
      json: { files, channel_id: channel, ...(post.text && { initial_comment: escape(post.text) }) },
      commit: true,
    });
    ctx.state.files = files.map((f) => f.id);
    ctx.saveState();
    return { id: done.files[0]?.id, url: done.files[0]?.permalink };
  },

  async numbers(ctx, [id]) {
    if (!isMessage(id!)) return [{ numbers: {}, note: "Slack gives no numbers for posts with files." }];
    const reply = await ctx.http(`https://slack.com/api/reactions.get?${new URLSearchParams({ channel: ctx.creds.channel!, timestamp: id!, full: "true" })}`, { headers: { authorization: `Bearer ${ctx.creds.token}` } });
    const body = reply.json<{ ok: boolean; error?: string; message?: { reactions?: { name?: string; count: number }[]; reply_count?: number } }>();
    if (body.ok) return [{ numbers: { ...reactionNumbers((body.message?.reactions ?? []).map((r) => [r.name && `:${r.name}:`, r.count])), comments: body.message?.reply_count } }];
    if (body.error === "message_not_found") return [{ numbers: {}, gone: true }];
    if (body.error === "missing_scope") return [{ numbers: {}, note: "To count reactions in Slack, add the bot scope reactions:read to your Slack app and install it again." }];
    if (body.error === "ratelimited") throw new PublishError("retry", "Slack asks to slow down.");
    throw new SlackError(body.error ?? "unknown");
  },
  measures: { post: ["likes", "comments"], words: { likes: "Reactions", comments: "Replies", followers: "Members" }, silent: "Slack does not tell apps how many people saw a message, and gives no numbers for posts with files." },

  async account(ctx) {
    try {
      const { channel } = await slack<{ channel?: { num_members?: number } }>(ctx, `conversations.info?${new URLSearchParams({ channel: ctx.creds.channel!, include_num_members: "true" })}`);
      return { now: { followers: channel?.num_members } };
    } catch (e) {
      if (isCode(e, "missing_scope")) return { now: {}, note: "To see the number of members in Slack, add the bot scope channels:read to your Slack app, or groups:read for a private channel, and install it again." };
      throw e;
    }
  },

  async edit(ctx, post, { text }): Promise<Changed> {
    const ts = await findMessage(ctx, post.id);
    if (!ts) return "gone";
    try {
      await slack(ctx, "chat.update", { json: { channel: ctx.creds.channel, ts, text: escape(text) } });
      return "done";
    } catch (e) {
      if (isCode(e, "message_not_found")) return "gone";
      throw e;
    }
  },

  async remove(ctx, post): Promise<Changed> {
    const quietly = (work: Promise<unknown>, ...codes: string[]) => work.then(() => true, (e: unknown) => { if (isCode(e, ...codes)) return false; throw e; });
    const ts = await findMessage(ctx, post.id);
    let some = ts !== null && (await quietly(slack(ctx, "chat.delete", { json: { channel: ctx.creds.channel, ts } }), "message_not_found"));
    // The files would stay in the workspace without the message.
    for (const file of filesOf(ctx, post.id)) some = (await quietly(slack(ctx, "files.delete", { json: { file } }), "file_not_found", "file_deleted")) || some;
    return some ? "done" : "gone";
  },
};
