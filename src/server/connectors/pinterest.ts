import type { Options } from "../../shared/options.ts";
import { FITS } from "../../shared/pictures.ts";
import { PINTEREST_SCOPES } from "../../shared/signin.ts";
import { chosen, words } from "./beside.ts";
import type { HttpReply } from "./http.ts";
import { heard, keyPlace, quote, signInPage } from "./oauth.ts";
import { type Changed, type Connector, type ConnectorCtx, type Credentials, type MediaFile, type Outgoing, type Published, PublishError, type Reading } from "./types.ts";

const API = "https://api.pinterest.com/v5";
/** Videos go to a storage place, which takes them without the key. */
const STORE = "pinterest-media-upload.s3-accelerate.amazonaws.com";
const REFUSALS = [400, 401, 403, 404, 409, 415, 422, 429, 500, 502, 503, 504];
const keys = keyPlace({ name: "Pinterest", address: `${API}/oauth/token`, basic: true });

/** An answer from Pinterest that says no. */
class PinterestProblem extends PublishError {
  status: number;
  constructor(kind: PublishError["kind"], message: string, status: number, code: number, said: string, retryAfter: number | null = null) {
    super(kind, message, retryAfter);
    this.status = status;
    this.code = code;
    this.said = said;
  }
}
const refused = (e: unknown, status: number): e is PinterestProblem => e instanceof PinterestProblem && e.status === status;

function explain(ctx: ConnectorCtx, reply: HttpReply, commit = false): PinterestProblem {
  let body: { code?: number; message?: string } = {};
  try {
    body = JSON.parse(reply.text) as typeof body;
  } catch {
    // An error page. The status says enough.
  }
  const { status } = reply;
  const said = heard(ctx, body.message);
  const tail = quote("Pinterest", said);
  const make = (kind: PublishError["kind"], message: string, after: number | null = null) => new PinterestProblem(kind, message, status, body.code ?? status, said, after);
  if (status === 401) return Object.assign(make("fatal", "Pinterest no longer accepts the saved sign-in. Open Channels, press Connect again and sign in once more."), { login: true });
  if (status === 403) return make("fatal", /trial/i.test(said)
    ? `Pinterest still treats your app as a trial, and allows this only with Standard access. The guide under Connect again explains how to ask for it.${tail}`
    : `Pinterest does not allow this for your app or your account.${tail}`);
  if (status === 429) {
    const after = Number(reply.headers.get("x-ratelimit-reset") ?? reply.headers.get("retry-after")) * 1000;
    return make("retry", "Pinterest allows only a limited number of requests, and they are used up for now.", after > 0 ? after : null);
  }
  if (status >= 500) return make(commit ? "unknown" : "retry", "Pinterest has a problem on its side.");
  return make("fatal", tail ? `Pinterest refused this.${tail}` : `Pinterest refused this without giving a reason (${status}).`);
}

async function ask(ctx: ConnectorCtx, path: string, o: { method?: string; json?: unknown; commit?: boolean; timeout?: number } = {}): Promise<HttpReply> {
  const reply = await ctx.http(`${API}/${path}`, { ...o, accept: REFUSALS, headers: { authorization: `Bearer ${ctx.creds.token}` } });
  if (reply.status >= 400) throw explain(ctx, reply, o.commit);
  return reply;
}

interface Me { id?: string; username?: string; follower_count?: number; following_count?: number; pin_count?: number; monthly_views?: number }
const me = async (ctx: ConnectorCtx) => (await ask(ctx, "user_account")).json<Me>();
interface Board { id: string; name: string; privacy?: string }

async function boards(ctx: ConnectorCtx): Promise<Board[]> {
  const found: Board[] = [];
  let bookmark: string | null = "";
  for (let i = 0; i < 10 && bookmark !== null; i++) {
    const { items = [], bookmark: next = null }: { items?: Board[]; bookmark?: string | null } = (await ask(ctx, `boards?page_size=100${bookmark && `&bookmark=${encodeURIComponent(bookmark)}`}`)).json();
    found.push(...items);
    bookmark = next || null;
  }
  return found;
}

const picture = async (m: MediaFile) => ({ content_type: m.mime, data: (await m.read()).toString("base64") });

async function putVideo(ctx: ConnectorCtx, file: MediaFile): Promise<string> {
  const { media_id, upload_url, upload_parameters } = (await ask(ctx, "media", { json: { media_type: "video" } })).json<{ media_id: string; upload_url: string; upload_parameters: Record<string, string> }>();
  const form = new FormData();
  for (const [key, value] of Object.entries(upload_parameters)) form.append(key, value);
  // The file has to be the last part.
  form.append("file", new Blob([new Uint8Array(await file.read())], { type: file.mime }), "video.mp4");
  await ctx.http(upload_url, { body: form, timeout: 600_000 });
  for (let wait = 3_000, spent = 0; spent < 300_000; spent += wait, wait = Math.min(wait * 1.5, 15_000)) {
    await ctx.sleep(wait);
    const { status } = (await ask(ctx, `media/${media_id}`)).json<{ status?: string }>();
    if (status === "succeeded") return media_id;
    if (status === "failed") throw new PublishError("fatal", `Pinterest could not read ${file.name}. Use an MP4 with H.264 video, at least 4 seconds long.`);
  }
  throw new PublishError("retry", "Pinterest is still working on the video.");
}

/** A tap on a pin opens this address. Links inside the text cannot be tapped there. */
const linkIn = (text: string) => /https?:\/\/[^\s<>"]+/.exec(text)?.[0].replace(/[.,;:!?)]+$/, "").slice(0, 2_048);
const pin = ({ title, text }: { title: string; text: string }, o: Options = {}) => {
  const link = words(o, "link") || linkIn(text);
  return { title: title.trim(), description: text.trim(), ...(link && { link }) };
};

const usual = ({ board, boardName }: Credentials): Options => ({ ...(board && { board }), ...(boardName && { boardName }) });

async function publish(ctx: ConnectorCtx, post: Outgoing): Promise<Published> {
  const o = chosen(post, usual(ctx.creds));
  const [first] = post.media;
  if (!first) throw new PublishError("fatal", "A pin needs a picture or a video.");
  const video = post.media.find((m) => m.mime.startsWith("video/"));
  if (video && post.media.length > 1) throw new PublishError("fatal", "Pinterest shows a video only on its own. Remove the other files.");
  const media_source = video
    ? { source_type: "video_id", media_id: await putVideo(ctx, video), ...(post.cover ? { cover_image_content_type: post.cover.mime, cover_image_data: (await post.cover.read()).toString("base64") } : { cover_image_key_frame_time: 1 }) }
    : post.media.length > 1 ? { source_type: "multiple_image_base64", items: await Promise.all(post.media.map(picture)) } : { source_type: "image_base64", ...(await picture(first)) };
  const { id } = (await ask(ctx, "pins", {
    commit: true, timeout: 180_000,
    json: { board_id: words(o, "board"), ...pin(post, o), ...(first.alt && { alt_text: first.alt.slice(0, 500) }), ...(post.media.some((m) => m.ai) && { ai_disclosures: { values: ["AI_MODIFIED"] } }), media_source },
  })).json<{ id: string }>();
  return { id, url: `https://www.pinterest.com/pin/${id}/` };
}

async function change(work: Promise<unknown>): Promise<Changed> {
  try {
    await work;
    return "done";
  } catch (e) {
    if (refused(e, 404)) return "gone";
    throw e;
  }
}

async function reading(ctx: ConnectorCtx, id: string): Promise<Reading> {
  try {
    const { pin_metrics } = (await ask(ctx, `pins/${id}?pin_metrics=true`)).json<{ pin_metrics?: { lifetime_metrics?: Record<string, number>; "90d"?: Record<string, number> } | null }>();
    const m = pin_metrics?.lifetime_metrics ?? pin_metrics?.["90d"];
    if (!m) return { numbers: {}, note: "Pinterest has no numbers for this pin yet." };
    return { numbers: { views: m.impression, likes: m.reaction, comments: m.comment, saves: m.save, clicks: m.pin_click, ...(m.clickthrough !== undefined && { "click:to your link": m.clickthrough }) } as Reading["numbers"] };
  } catch (e) {
    if (refused(e, 404)) return { numbers: {}, gone: true };
    throw e;
  }
}

const NEW = "new";

export const pinterest: Connector = {
  network: "pinterest",
  name: "Pinterest",
  description: "Pins up to 5 pictures, or a video, to one of your boards.",
  wizard: "signin",
  identity: ["user"],
  fields: [{ key: "id", label: "App ID", type: "text", required: true }, { key: "secret", label: "App secret key", type: "secret", required: true }],
  guide: ["Follow the steps to get an app of your own at Pinterest.", "Sign in there and choose a board."],
  limits: { text: 800, title: 100, media: 5, mediaTypes: [...FITS.pinterest!.types, "video/mp4"], mediaSize: FITS.pinterest!.size, videoSize: 50_000_000, videoAlone: true, needsMedia: true },
  hosts: () => ["api.pinterest.com", STORE],
  signIn: {
    host: "localhost",
    page: ({ id }, { back, state }) => signInPage("https://www.pinterest.com/oauth/", { client_id: id, redirect_uri: back, response_type: "code", scope: PINTEREST_SCOPES.join(","), state }),
    async keys(ctx, { code, back }) {
      const { creds } = await keys.first(ctx, code, back);
      const { id, username } = await me({ ...ctx, creds });
      return { ...creds, user: id ?? username ?? "" };
    },
    async ask(ctx) {
      const list = await boards(ctx);
      return {
        who: `@${(await me(ctx)).username ?? "Pinterest"}`,
        fields: [
          { key: "board", label: "Board for your pins", type: "select", required: true, options: [...list.map((b) => ({ value: b.id, label: b.privacy === "SECRET" ? `${b.name} (secret: only you see it)` : b.name })), { value: NEW, label: "Make a new board" }], ...(!list.length && { value: NEW }) },
          { key: "newBoard", label: "Name of the new board", type: "text", required: true, when: ["board", NEW], help: "Choose words that people search for, such as “Autumn soups”. Everyone can see the board." },
        ],
      };
    },
    async settle(ctx, { board, newBoard }) {
      if (board !== NEW) return { ...ctx.creds, board: board!, boardName: (await boards(ctx)).find((b) => b.id === board)?.name ?? "" };
      const name = newBoard!.slice(0, 180);
      return { ...ctx.creds, board: (await ask(ctx, "boards", { json: { name } })).json<Board>().id, boardName: name };
    },
  },
  renew: keys.renew,
  async verify(ctx) {
    const [{ username }, board] = await Promise.all([me(ctx), ask(ctx, `boards/${ctx.creds.board}`).then((r) => r.json<Board>(), (e: unknown) => {
      throw refused(e, 404) ? new PublishError("fatal", "The board is no longer on Pinterest. Press Connect again and choose another one.") : e;
    })]);
    return { label: `@${username} · ${board.name}`, ...(board.privacy === "SECRET" && { note: "This board is secret, so only you see its pins." }) };
  },
  publish,
  usual,
  choices: async (ctx, what) => (what === "boards" ? (await boards(ctx)).map((b) => ({ value: b.id, label: b.privacy === "SECRET" ? `${b.name} (secret)` : b.name })) : []),
  numbers: (ctx, ids) => Promise.all(ids.map((id) => reading(ctx, id))),
  async account(ctx) {
    const u = await me(ctx);
    return { now: { followers: u.follower_count, following: u.following_count, posts: u.pin_count } as Reading["numbers"], recent: { views: u.monthly_views } as Reading["numbers"] };
  },
  measures: { post: ["views", "likes", "comments", "saves", "clicks"], words: { likes: "Reactions", posts: "Pins" }, silent: "Pinterest does not tell how many different people saw a pin." },
  edit: (ctx, post, next) => change(ask(ctx, `pins/${post.id}`, { method: "PATCH", json: pin(next, post.options) })),
  remove: (ctx, post) => change(ask(ctx, `pins/${post.id}`, { method: "DELETE" })),
};
