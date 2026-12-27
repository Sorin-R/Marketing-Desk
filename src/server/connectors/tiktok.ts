import { TIKTOK_SCOPES } from "../../shared/signin.ts";
import type { ConnectorField } from "../../shared/types.ts";
import type { HttpReply } from "./http.ts";
import { type Options, TIKTOK_LEVELS } from "../../shared/options.ts";
import { chosen, words } from "./beside.ts";
import { challenge, heard, keyPlace, quote, signInPage } from "./oauth.ts";
import { type Connector, type ConnectorCtx, type Credentials, keyOf, type Outgoing, type Published, PublishError, type Reading } from "./types.ts";

const API = "https://open.tiktokapis.com/v2";
const REFUSALS = [400, 401, 403, 404, 429, 500, 502, 503, 504];
const keys = keyPlace({ name: "TikTok", address: `${API}/oauth/token/`, form: ({ id = "", secret = "" }) => ({ client_key: id, client_secret: secret }) });

/** What the most common refusals mean for the owner. TikTok's own words come after it. */
const MEANS: Record<string, string> = {
  unaudited_client_can_only_post_to_private_accounts: "TikTok has not checked your app, so it posts directly only while your TikTok account is private, and only you see the video. To reach other people, press Connect again and choose the inbox.",
  privacy_level_option_mismatch: "Your TikTok account does not offer this choice of who can see the video. Choose another one in the post.",
  spam_risk_too_many_pending_share: "Five videos already wait in your TikTok inbox. Finish or delete them in the TikTok app first.",
  spam_risk_too_many_posts: "TikTok takes no more videos from your account today. Try again tomorrow.",
  spam_risk_user_banned_from_posting: "TikTok does not let your account post at the moment. Look into the TikTok app.",
  reached_active_user_cap: "TikTok lets your app post for only a few people a day, and that number is reached. Try again tomorrow.",
  scope_not_authorized: "The saved sign-in does not allow this. Press Connect again and allow everything that TikTok asks.",
};

/** TikTok says in the answer whether it worked, also when the status is 200. */
async function ask(ctx: ConnectorCtx, path: string, json?: unknown): Promise<HttpReply> {
  const reply = await ctx.http(`${API}/${path}`, { ...(json !== undefined && { json }), accept: REFUSALS, headers: { authorization: `Bearer ${ctx.creds.token}` } });
  let error: { code?: string; message?: string } = {};
  try {
    error = (JSON.parse(reply.text) as { error?: typeof error }).error ?? {};
  } catch {
    // An error page. The status says enough.
  }
  const { status } = reply;
  if (status < 400 && (error.code ?? "ok") === "ok") return reply;
  const code = error.code ?? String(status);
  const said = heard(ctx, error.message);
  const tail = quote("TikTok", said);
  const make = (kind: PublishError["kind"], message: string, after: number | null = null) => Object.assign(new PublishError(kind, message, after), { code, said });
  if (code === "access_token_invalid" || (status === 401 && code !== "scope_not_authorized")) throw Object.assign(make("fatal", "TikTok no longer accepts the saved sign-in. Open Channels, press Connect again and sign in once more."), { login: true });
  if (MEANS[code]) throw make("fatal", MEANS[code] + tail);
  if (status === 429 || code === "rate_limit_exceeded") throw make("retry", "TikTok asks to slow down.", Number(reply.headers.get("retry-after")) * 1000 || null);
  if (status >= 500 || code === "internal_error") throw make("retry", "TikTok has a problem on its side.");
  throw make("fatal", tail ? `TikTok refused this.${tail}` : `TikTok refused this without giving a reason (${code}).`);
}

interface Person { open_id: string; display_name?: string; follower_count?: number; following_count?: number; likes_count?: number; video_count?: number }
const person = async (ctx: ConnectorCtx, fields: string) => (await ask(ctx, `user/info/?fields=${fields}`)).json<{ data: { user: Person } }>().data.user;
interface Creator { creator_username?: string; privacy_level_options?: string[]; comment_disabled?: boolean; duet_disabled?: boolean; stitch_disabled?: boolean }
const creator = async (ctx: ConnectorCtx) => (await ask(ctx, "post/publish/creator_info/query/", {})).json<{ data: Creator }>().data;
const may = (ctx: ConnectorCtx, scope: string) => (ctx.creds.scopes ?? "").split(",").includes(scope);

const levelsOf = async (ctx: ConnectorCtx) => ((await creator(ctx)).privacy_level_options ?? []).map((value) => ({ value, label: TIKTOK_LEVELS[value] ?? value }));
/** Asked when the channel was connected. Each post can say something else. */
const usual = ({ how, privacy, comments, duet, stitch, advert }: Credentials): Options =>
  how === "direct" ? { how, ...(privacy && { privacy }), comments: !!comments, duet: !!duet, stitch: !!stitch, ...(advert && { advert }) } : { ...(how && { how }) };

async function questions(ctx: ConnectorCtx): Promise<ConnectorField[]> {
  const inbox = may(ctx, "video.upload");
  const direct = may(ctx, "video.publish");
  if (!inbox && !direct) throw new PublishError("fatal", "TikTok did not give the right to post. Sign in again, and leave everything switched on that TikTok asks. If it did not ask about posting, the scopes video.upload and video.publish are missing in your TikTok app.");
  const levels = direct ? await levelsOf(ctx) : [];
  const when: ConnectorField["when"] = ["how", "direct"];
  return [
    {
      key: "how", label: "How should videos get to TikTok?", type: "select", required: true,
      options: [...(inbox ? [{ value: "inbox", label: "Into my TikTok inbox. I finish and post them in the TikTok app" }] : []), ...(direct ? [{ value: "direct", label: "Straight onto my profile" }] : [])],
      help: "Straight onto your profile, TikTok shows videos only to you until it has checked your app, and your account has to be private. The inbox does not have this rule in TikTok's documentation.",
    },
    ...(direct ? [
      { key: "privacy", label: "Who can see new videos?", type: "select", required: true, when, options: levels, help: "Until TikTok has checked your app, only “Only you” works." },
      { key: "comments", label: "People may comment", type: "checkbox", when },
      { key: "duet", label: "People may make a Duet with the video", type: "checkbox", when },
      { key: "stitch", label: "People may use parts of it (Stitch)", type: "checkbox", when },
      {
        key: "advert", label: "Do your videos advertise something?", type: "select", required: true, when,
        options: [{ value: "own", label: "Yes, my own business. TikTok labels them “Promotional content”" }, { value: "partner", label: "Yes, somebody else's business. TikTok labels them “Paid partnership”" }, { value: "none", label: "No" }],
      },
      { key: "agreed", label: "I agree to TikTok's Music Usage Confirmation, and for paid partnerships also to its Branded Content Policy", type: "checkbox", required: true, when, help: "TikTok asks this of everybody who posts. You find both texts on tiktok.com/legal." },
    ] satisfies ConnectorField[] : []),
  ];
}

interface Where { status?: string; fail_reason?: string; uploaded_bytes?: number; post?: string }
async function look(ctx: ConnectorCtx, publish_id: string): Promise<Where> {
  const reply = await ask(ctx, "post/publish/status/fetch/", { publish_id });
  // These numbers are too long for JavaScript, so they are taken from the text.
  const post = /"publicaly_available_post_id"\s*:\s*\[\s*"?(\d+)/.exec(reply.text)?.[1];
  return { ...reply.json<{ data?: Where }>().data, post };
}

const FAILED: Record<string, string> = {
  file_format_check_failed: "it cannot read this kind of video. Use an MP4 with H.264 video",
  duration_check_failed: "the video is too short, or too long for your account",
  frame_rate_check_failed: "the video needs between 23 and 60 pictures a second",
  picture_size_check_failed: "the picture is too small or too large. Both sides need between 360 and 4096 pixels",
  publish_cancelled: "it was cancelled",
  auth_removed: "your app lost its rights while TikTok was working. Press Connect again",
  spam_risk_too_many_posts: "it takes no more videos from your account today",
  spam_risk_user_banned_from_posting: "it does not let your account post at the moment",
  spam_risk_text: "it takes the text for spam",
  spam_risk: "it takes the video for spam",
};
const INBOX = "The video is in your TikTok inbox. Open the TikTok app on your phone, tap the message about it, paste the text and post it.";

/** Opens a place for the video and sends it. TikTok works on it only when it has all of it. */
async function send(ctx: ConnectorCtx, post: Outgoing, direct: boolean): Promise<string> {
  const [file] = post.media as [Outgoing["media"][number]];
  const bytes = await file.read();
  const source_info = { source: "FILE_UPLOAD", video_size: bytes.length, chunk_size: bytes.length, total_chunk_count: 1 };
  const o = chosen(post, usual(ctx.creds));
  const privacy = words(o, "privacy");
  let json: unknown = { source_info };
  if (direct) {
    // TikTok wants every app to look at the settings of the account right before it posts.
    const c = await creator(ctx);
    if (!c.privacy_level_options?.includes(privacy)) throw new PublishError("fatal", MEANS.privacy_level_option_mismatch!);
    json = {
      source_info,
      post_info: {
        title: post.text.trim(), privacy_level: privacy, disable_comment: !o.comments || !!c.comment_disabled, disable_duet: !o.duet || !!c.duet_disabled, disable_stitch: !o.stitch || !!c.stitch_disabled,
        brand_content_toggle: o.advert === "partner", brand_organic_toggle: o.advert === "own", ...(typeof o.coverAt === "number" && { video_cover_timestamp_ms: Math.round(o.coverAt * 1000) }), ...(file.ai && { is_aigc: true }),
      },
    };
  }
  const { publish_id, upload_url } = (await ask(ctx, `post/publish/${direct ? "" : "inbox/"}video/init/`, json)).json<{ data: { publish_id: string; upload_url: string } }>().data;
  ctx.state.publish = publish_id;
  ctx.saveState();
  // When this breaks, the next attempt first asks how much arrived.
  await ctx.http(upload_url, { method: "PUT", timeout: 1_200_000, headers: { "content-type": file.mime, "content-range": `bytes 0-${bytes.length - 1}/${bytes.length}` }, body: new Uint8Array(bytes) });
  return publish_id;
}

async function publish(ctx: ConnectorCtx, post: Outgoing): Promise<Published> {
  const [file] = post.media;
  if (!file?.mime.startsWith("video/") || post.media.length > 1) throw new PublishError("fatal", "TikTok takes exactly one video for each post.");
  const direct = chosen(post, usual(ctx.creds)).how === "direct";
  const state = ctx.state as { publish?: string; key?: string; size?: number };
  // The inbox does not take the text along.
  const key = keyOf(direct ? post : { ...post, title: "", text: "", options: undefined }, direct);
  if (state.publish) {
    const before = await look(ctx, state.publish);
    if (before.status === "FAILED" || (before.status === "PROCESSING_UPLOAD" && (before.uploaded_bytes ?? 0) < (state.size ?? file.size))) delete state.publish;
    else if (state.key && state.key !== key) {
      // The owner changed the post after a try whose answer got lost. TikTok cannot swap the video, so the owner decides.
      delete state.publish;
      ctx.saveState();
      throw new PublishError("fatal", "TikTok already has this video the way it was before your last change. Look into the TikTok app and delete it there. Then press Try again to send the new one.");
    }
  }
  Object.assign(state, { key, size: file.size });
  const id = state.publish ?? (await send(ctx, post, direct));
  for (let wait = 3_000, spent = 0; spent < 300_000; spent += wait, wait = Math.min(wait * 1.5, 15_000)) {
    const now = await look(ctx, id);
    if (now.status === "SEND_TO_USER_INBOX") return { id, waits: INBOX };
    if (now.status === "PUBLISH_COMPLETE") return { id: now.post ?? id };
    if (now.status === "FAILED") {
      delete state.publish;
      ctx.saveState();
      if (now.fail_reason === "internal") throw new PublishError("retry", "TikTok had a problem with the video on its side.");
      throw Object.assign(new PublishError("fatal", `TikTok did not take the video, because ${FAILED[now.fail_reason ?? ""] ?? `of a reason that it calls “${now.fail_reason ?? "unknown"}”`}.`), { code: now.fail_reason, said: now.fail_reason });
    }
    await ctx.sleep(wait);
  }
  // TikTok has the whole video and goes on without the app.
  return direct ? { id } : { id, waits: `TikTok is still working on the video. A message about it will come to your TikTok inbox. ${INBOX.split(". ").slice(1).join(". ")}` };
}

interface Clip { id: string; share_url?: string; view_count?: number; like_count?: number; comment_count?: number; share_count?: number }

/** Until a video is public, TikTok knows it only by the number of the upload. */
async function numbers(ctx: ConnectorCtx, ids: string[]): Promise<Reading[]> {
  const posts = await Promise.all(ids.map(async (id) => (/^\d+$/.test(id) ? id : (await look(ctx, id)).post)));
  const open = posts.filter((p) => p !== undefined);
  const clips = new Map<string, Clip>();
  if (open.length) for (const v of (await ask(ctx, "video/query/?fields=id,share_url,view_count,like_count,comment_count,share_count", { filters: { video_ids: open } })).json<{ data: { videos?: Clip[] } }>().data.videos ?? []) clips.set(v.id, v);
  return ids.map((id, i): Reading => {
    const post = posts[i];
    if (!post) return { numbers: {}, note: "TikTok tells numbers only for videos that everyone can see." };
    const v = clips.get(post);
    const name = post !== id && { id: post, ...(v?.share_url && { url: v.share_url }) };
    if (!v) return { numbers: {}, ...name, note: "TikTok does not show this video to the app. It may be private or deleted." };
    return { numbers: { views: v.view_count, likes: v.like_count, comments: v.comment_count, shares: v.share_count } as Reading["numbers"], ...name };
  });
}

export const tiktok: Connector = {
  network: "tiktok",
  name: "TikTok",
  description: "Sends videos to your TikTok inbox, where you finish them, or straight to your profile.",
  wizard: "signin",
  identity: ["user"],
  fields: [{ key: "id", label: "Client key", type: "text", required: true }, { key: "secret", label: "Client secret", type: "secret", required: true }],
  guide: ["Follow the steps to get an app of your own at TikTok.", "Sign in there and choose how videos get to TikTok."],
  limits: { text: 2_200, media: 1, mediaTypes: ["video/mp4"], mediaSize: 50_000_000, needsMedia: true },
  hosts: () => ["open.tiktokapis.com", "open-upload.tiktokapis.com"],
  signIn: {
    // TikTok sends people back to a program only on their own computer.
    local: true,
    page: ({ id }, { back, state, verifier }) => signInPage("https://www.tiktok.com/v2/auth/authorize/", { client_key: id, response_type: "code", scope: TIKTOK_SCOPES.join(","), redirect_uri: back, state, code_challenge: challenge(verifier, "hex"), code_challenge_method: "S256" }),
    async keys(ctx, { code, back, verifier }) {
      const { answer, creds } = await keys.first(ctx, code, back, verifier);
      return { ...creds, user: answer.open_id ?? "", scopes: answer.scope ?? "" };
    },
    ask: async (ctx) => ({ who: (await person(ctx, "open_id,display_name")).display_name ?? "your account", fields: await questions(ctx) }),
    async settle(ctx, answers) {
      if (answers.how === "direct" && answers.advert === "partner" && answers.privacy === "SELF_ONLY") throw new PublishError("fatal", "TikTok does not allow a paid partnership that only you can see. Choose who can see it, or something else for the advertising.");
      return { ...ctx.creds, ...answers };
    },
  },
  renew: keys.renew,
  async verify(ctx) {
    const { how } = ctx.creds;
    return {
      label: `${(await person(ctx, "open_id,display_name")).display_name ?? "TikTok"} · ${how === "direct" ? "straight to the profile" : "to the inbox"}`,
      limits: { approve: how === "direct" ? "By posting, you agree to TikTok's Music Usage Confirmation, and for paid partnerships also to its Branded Content Policy." : "The video goes to your TikTok inbox. You finish and post it in the TikTok app. TikTok does not take the text along, so the app gives it to you to copy." },
    };
  },
  publish,
  usual,
  choices: async (ctx, what) => (what === "levels" && ctx.creds.how === "direct" ? levelsOf(ctx) : []),
  numbers,
  numbersAtOnce: 20,
  async account(ctx) {
    if (!may(ctx, "user.info.stats")) return { now: {}, note: "TikTok did not give the right to read the number of followers. Press Connect again to allow it." };
    const u = await person(ctx, "open_id,follower_count,following_count,likes_count,video_count");
    return { now: { followers: u.follower_count, following: u.following_count, likes: u.likes_count, posts: u.video_count } as Reading["numbers"] };
  },
  measures: { post: ["views", "likes", "comments", "shares"], words: { posts: "Videos" }, silent: "TikTok shows watch time and saves only in its own app." },
};
