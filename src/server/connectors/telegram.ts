import { filePart, type HttpReply } from "./http.ts";
import type { Options } from "../../shared/options.ts";
import { chosen, names, words } from "./beside.ts";
import { type Changed, type Connector, type ConnectorCtx, PublishError } from "./types.ts";

interface Message {
  message_id: number;
  chat: { id: number; username?: string };
}

const api = (ctx: ConnectorCtx, method: string) => `https://api.telegram.org/bot${ctx.creds.token}/${method}`;

function result<T>(reply: HttpReply): T {
  const body = reply.json<{ ok: boolean; result: T; description?: string; parameters?: { retry_after?: number } }>();
  if (body.ok) return body.result;
  if (reply.status === 429) throw new PublishError("retry", "Telegram asks to slow down.", (body.parameters?.retry_after ?? 30) * 1000);
  const text = body.description ?? "unknown reason";
  if (reply.status === 401 || reply.status === 404) throw new PublishError("fatal", "Telegram does not accept the bot token. Copy it again from BotFather.");
  if (/chat not found/i.test(text)) throw new PublishError("fatal", "Telegram cannot find the channel. Check its name, and add the bot to it as an administrator.");
  if (/not enough rights|not a member|kicked|need administrator/i.test(text)) throw new PublishError("fatal", "The bot is not allowed to post there. Make it an administrator of the channel.");
  throw new PublishError("fatal", `Telegram said: ${text}`);
}

const HANDLED = [400, 401, 403, 404, 429];

const DAY = 24 * 3_600_000;
/** The words are Telegram's. It has no numbers for these cases. */
const missing = (text: string) => /message to (edit|delete) not found|message_id_invalid|message identifier is not specified/i.test(text);
/** Like `result`, for a message that may be gone or may not need a change. */
function changed(reply: HttpReply): Changed {
  const { ok, description = "" } = reply.json<{ ok: boolean; description?: string }>();
  if (ok || /message is not modified/i.test(description)) return "done";
  if (missing(description)) return "gone";
  if (/can't be (deleted|edited)/i.test(description)) throw new PublishError("fatal", "Telegram does not let the bot do this with this post. Do it yourself in the Telegram app.");
  result(reply);
  return "done";
}

const under = (o: Options) => {
  const label = words(o, "button"), url = words(o, "link");
  return label && url ? { reply_markup: { inline_keyboard: [[{ text: label, url }]] } } : {};
};

export const telegram: Connector = {
  network: "telegram",
  name: "Telegram",
  description: "Posts to your Telegram channel or group through your own bot.",
  identity: ["chat"],
  fields: [
    { key: "token", label: "Bot token", type: "secret", required: true, placeholder: "123456789:AA..." },
    { key: "chat", label: "Channel or group", type: "text", required: true, placeholder: "@yourchannel", help: "The public @name. Private channels need the number that starts with -100." },
  ],
  guide: [
    "In Telegram, open a chat with @BotFather and send /newbot.",
    "Choose a name. BotFather replies with a token. Copy it here.",
    "Open your channel, then Administrators, and add your new bot. Allow it to post messages.",
  ],
  limits: { text: 4096, textWithMedia: 1024, media: 10, mediaTypes: ["image/jpeg", "image/png", "image/webp", "video/mp4"], mediaSize: 10_000_000 },
  hosts: () => ["api.telegram.org"],

  async verify(ctx) {
    const me = result<{ id: number; username: string }>(await ctx.http(api(ctx, "getMe"), { accept: HANDLED }));
    const chat = result<{ title?: string; username?: string; type: string }>(await ctx.http(api(ctx, "getChat"), { json: { chat_id: ctx.creds.chat }, accept: HANDLED }));
    const member = result<{ status: string; can_post_messages?: boolean }>(await ctx.http(api(ctx, "getChatMember"), { json: { chat_id: ctx.creds.chat, user_id: me.id }, accept: HANDLED }));
    if (chat.type === "channel" && !(member.status === "administrator" && member.can_post_messages)) {
      throw new PublishError("fatal", `Add @${me.username} to the channel as an administrator who may post messages.`);
    }
    return { label: chat.title ?? chat.username ?? ctx.creds.chat! };
  },

  measures: { post: [], words: { followers: "Members" }, silent: "Telegram tells a bot how many members the channel has, but not the views of a post. You see them in the Telegram app and can type them in." },
  async account(ctx) {
    return { now: { followers: result<number>(await ctx.http(api(ctx, "getChatMemberCount"), { json: { chat_id: ctx.creds.chat }, accept: HANDLED })) } };
  },

  async publish(ctx, post) {
    const chat = ctx.creds.chat!;
    const o = chosen(post);
    const all = { ...(o.quiet && { disable_notification: true }), ...(o.protect && { protect_content: true }) };
    const answers = names(o, "poll");
    let sent: Message;
    if (post.media.length === 0 && answers.length) {
      sent = result(await ctx.http(api(ctx, "sendPoll"), { json: { chat_id: chat, question: post.text.trim(), options: answers.map((text) => ({ text })), ...(o.pollMany && { allows_multiple_answers: true }), ...all, ...under(o) }, commit: true, accept: HANDLED }));
    } else if (post.media.length === 0) {
      sent = result(await ctx.http(api(ctx, "sendMessage"), { json: { chat_id: chat, text: post.text, ...all, ...under(o) }, commit: true, accept: HANDLED }));
    } else {
      const form = new FormData();
      form.set("chat_id", chat);
      for (const key of Object.keys(all)) form.set(key, "true");
      const kind = (mime: string) => (mime.startsWith("video/") ? "video" : "photo");
      if (post.media.length === 1) {
        const file = post.media[0]!;
        if (post.text) form.set("caption", post.text);
        form.set(kind(file.mime), await filePart(file), file.name);
        if (o.above && post.text) form.set("show_caption_above_media", "true");
        if (o.hidden) form.set("has_spoiler", "true");
        for (const [key, value] of Object.entries(under(o))) form.set(key, JSON.stringify(value));
        if (kind(file.mime) === "video") {
          form.set("supports_streaming", "true");
          if (file.width && file.height) for (const key of ["width", "height"] as const) form.set(key, String(file[key]));
          if (post.cover) {
            form.set("cover", "attach://cover_file");
            form.set("cover_file", await filePart(post.cover), post.cover.name);
          }
        }
        sent = result(await ctx.http(api(ctx, kind(file.mime) === "video" ? "sendVideo" : "sendPhoto"), { body: form, commit: true, accept: HANDLED, timeout: 180_000 }));
      } else {
        form.set("media", JSON.stringify(post.media.map((m, i) => ({ type: kind(m.mime), media: `attach://file${i}`, ...(i === 0 && post.text && { caption: post.text }) }))));
        for (const [i, m] of post.media.entries()) form.set(`file${i}`, await filePart(m), m.name);
        const album = result<Message[]>(await ctx.http(api(ctx, "sendMediaGroup"), { body: form, commit: true, accept: HANDLED, timeout: 180_000 }));
        sent = album[0]!;
        // For Telegram every picture is a message of its own. To delete the post, all of them have to go.
        ctx.state.messages = album.map((m) => m.message_id);
        ctx.saveState();
      }
    }
    const internal = /^-100(\d+)$/.exec(String(sent.chat.id))?.[1];
    const where = sent.chat.username ?? (internal ? `c/${internal}` : null);
    return { id: String(sent.message_id), url: where ? `https://t.me/${where}/${sent.message_id}` : undefined };
  },

  ways: (post, state, now) => ({
    ...(names(post.options ?? {}, "poll").length && { edit: { by: "no", note: "Telegram does not allow a change of a poll." } }),
    remove: now - post.sentAt > 2 * DAY ? { by: "hand", note: "Telegram lets a bot delete a post only in the first 48 hours. After that, you can still delete it yourself in the Telegram app." }
      : post.media > 1 && !state.messages ? { by: "hand", note: "This group of pictures was posted by an older version of the app, which did not note all of them. Delete it yourself in the Telegram app." } : undefined,
  }),

  async edit(ctx, post, { text }) {
    // What is not named again disappears.
    const about = { chat_id: ctx.creds.chat, message_id: Number(post.id), ...under(post.options ?? {}), ...(post.media && post.options?.above && { show_caption_above_media: true }) };
    return changed(await (post.media ? ctx.http(api(ctx, "editMessageCaption"), { json: { ...about, caption: text }, accept: HANDLED }) : ctx.http(api(ctx, "editMessageText"), { json: { ...about, text }, accept: HANDLED })));
  },

  async remove(ctx, post) {
    const all = (ctx.state.messages as number[] | undefined) ?? [Number(post.id)];
    const answers: Changed[] = [];
    for (const message_id of all) answers.push(changed(await ctx.http(api(ctx, "deleteMessage"), { json: { chat_id: ctx.creds.chat, message_id }, accept: HANDLED })));
    return answers.includes("done") ? "done" : "gone";
  },
};
