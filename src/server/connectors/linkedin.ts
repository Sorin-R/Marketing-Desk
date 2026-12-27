import { LINKEDIN_KEY_DAYS, LINKEDIN_PAGE_SCOPES } from "../../shared/linkedin.ts";
import { FITS } from "../../shared/pictures.ts";
import type { Numbers } from "../../shared/results.ts";
import type { Limits } from "../../shared/types.ts";
import type { Options } from "../../shared/options.ts";
import { toSrt } from "../../shared/captions.ts";
import { Beside, chosen, names, words } from "./beside.ts";
import type { HttpReply } from "./http.ts";
import { type AccountReading, type Changed, type Connector, type ConnectorCtx, type MediaFile, type Outgoing, type Published, PublishError, type Reading } from "./types.ts";

const API = "https://api.linkedin.com";
const DAY = 86_400_000;
/** What this file was written for. LinkedIn brings out a version every month and switches each one off after about a year. */
const MADE_FOR = "202611";
let version = MADE_FOR;
const REFUSALS = [400, 401, 403, 404, 405, 409, 410, 413, 415, 422, 426, 429, 500, 502, 503, 504];

/** An answer from LinkedIn that says no. */
class LinkedInProblem extends PublishError {
  status: number;
  constructor(kind: PublishError["kind"], message: string, status: number, code: string, said: string, retryAfter: number | null = null) {
    super(kind, message, retryAfter);
    this.status = status;
    this.code = code;
    this.said = said;
  }
}
const refused = (e: unknown, status: number): e is LinkedInProblem => e instanceof LinkedInProblem && e.status === status;

function explain(ctx: ConnectorCtx, reply: HttpReply, commit = false): LinkedInProblem {
  let body: { code?: string; message?: string } = {};
  try {
    body = JSON.parse(reply.text) as typeof body;
  } catch {
    // An error page. The status says enough.
  }
  const { status } = reply;
  const said = String(body.message ?? "").replaceAll(ctx.creds.token!, "[hidden]").slice(0, 300);
  const tail = said && ` LinkedIn said: ${said.replace(/[^.!?]$/, "$&.")}`;
  const make = (kind: PublishError["kind"], message: string, after: number | null = null) => new LinkedInProblem(kind, message, status, String(body.code ?? status), said, after);
  if (status === 401) return Object.assign(make("fatal", `LinkedIn no longer accepts the saved key. Every key ends after ${LINKEDIN_KEY_DAYS} days. Open Channels, press Connect again and paste a new one.`), { login: true });
  if (status === 403) return make("fatal", `The saved key does not allow this. Open Channels, press Connect again and make a key with all permissions from the guide.${tail}`);
  if (status === 409) return make("retry", "LinkedIn was busy with another change.");
  if (status === 426) return make("fatal", "LinkedIn has changed its rules for programs, and this version of the app does not know them yet. Please update the app.");
  if (status === 429) {
    const after = Number(reply.headers.get("retry-after")) * 1000;
    return make("retry", "LinkedIn allows only a limited number of requests a day, and they are used up. It counts afresh from midnight (UTC).", after > 0 ? after : DAY - (ctx.now() % DAY) + 300_000);
  }
  if (status >= 500) return make(commit ? "unknown" : "retry", "LinkedIn has a problem on its side.");
  if (/duplicate/i.test(said)) return make("fatal", "LinkedIn says that the same post is online already, and takes no second one. Change the text a little.");
  return make("fatal", tail ? `LinkedIn refused this.${tail}` : `LinkedIn refused this without giving a reason (${status}).`);
}

/** The one that worked last. Once it is switched off, the oldest one that still works, because it differs the least from ours. */
function versions(now: number): string[] {
  const month = new Date(now).getUTCFullYear() * 12 + new Date(now).getUTCMonth();
  const newer = Array.from({ length: 13 }, (_, i) => month - 12 + i).map((m) => `${Math.floor(m / 12)}${String((m % 12) + 1).padStart(2, "0")}`);
  return [...new Set([version, MADE_FOR, ...newer.filter((v) => v > MADE_FOR)])];
}

/** One request to LinkedIn. The key travels in a header, because addresses end up in log files. */
async function ask(ctx: ConnectorCtx, path: string, o: { method?: string; json?: unknown; act?: string; commit?: boolean } = {}): Promise<HttpReply> {
  let reply!: HttpReply;
  for (const v of versions(ctx.now())) {
    reply = await ctx.http(`${API}/rest/${path}`, {
      method: o.method, json: o.json, commit: o.commit, accept: REFUSALS,
      headers: { authorization: `Bearer ${ctx.creds.token}`, "linkedin-version": v, "x-restli-protocol-version": "2.0.0", ...(o.act && { "x-restli-method": o.act }) },
    });
    // It looks at the version before it does anything, so trying again cannot post twice.
    if (reply.status === 426) continue;
    version = v;
    break;
  }
  if (reply.status >= 400) throw explain(ctx, reply, o.commit);
  return reply;
}

const enc = encodeURIComponent;
const RESERVED = /[|{}@[\]()<>#\\*_~]/g;
const escape = (text: string) => text.replace(RESERVED, "\\$&");

/** LinkedIn reads some signs as commands, and cuts the text off at the first one that it does not understand. */
export const toLittle = (text: string): string =>
  text.replace(/https?:\/\/[^\s<>"]+|(?<![\p{L}\p{N}_&/])#([\p{L}\p{N}_]+)|[|{}@[\]()<>#\\*_~]/gu, (all, tag?: string) => (tag && /\p{L}/u.test(tag) ? `{hashtag|\\#|${escape(tag)}}` : escape(all)));

type Kind = "images" | "videos" | "documents";
const start = async <T>(ctx: ConnectorCtx, kind: Kind, owner: string, more = {}): Promise<T> =>
  (await ask(ctx, `${kind}?action=initializeUpload`, { json: { initializeUploadRequest: { owner, ...more } } })).json<{ value: T }>().value;

async function putPicture(ctx: ConnectorCtx, owner: string, file: MediaFile): Promise<string> {
  const { uploadUrl, image } = await start<{ uploadUrl: string; image: string }>(ctx, "images", owner);
  await ctx.http(uploadUrl, { method: "PUT", headers: { authorization: `Bearer ${ctx.creds.token}`, "content-type": file.mime }, body: new Uint8Array(await file.read()), timeout: 300_000 });
  return image;
}

async function putPaper(ctx: ConnectorCtx, owner: string, file: MediaFile): Promise<string> {
  const { uploadUrl, document } = await start<{ uploadUrl: string; document: string }>(ctx, "documents", owner);
  await ctx.http(uploadUrl, { method: "PUT", headers: { authorization: `Bearer ${ctx.creds.token}`, "content-type": "application/octet-stream" }, body: new Uint8Array(await file.read()), timeout: 300_000 });
  return document;
}

/** The cover and the subtitles belong to the upload, so they come before the post. The post goes out without them if they do not work. */
async function putVideo(ctx: ConnectorCtx, owner: string, file: MediaFile, beside: Beside, post: Outgoing): Promise<string> {
  const bytes = await file.read();
  const captions = words(chosen(post), "captions");
  const { cover } = post;
  interface Place { video: string; uploadToken?: string; uploadInstructions: { uploadUrl: string; firstByte: number; lastByte: number }[]; captionsUploadUrl?: string; thumbnailUploadUrl?: string }
  const { video, uploadToken = "", uploadInstructions, captionsUploadUrl, thumbnailUploadUrl } = await start<Place>(
    ctx, "videos", owner, { fileSizeBytes: bytes.length, uploadCaptions: !!captions, uploadThumbnail: !!cover },
  );
  const authorization = `Bearer ${ctx.creds.token}`;
  const uploadedPartIds: string[] = [];
  for (const part of uploadInstructions) {
    // These addresses carry a permission of their own, so the key stays here.
    const { headers } = await ctx.http(part.uploadUrl, { method: "PUT", headers: { "content-type": "application/octet-stream" }, body: new Uint8Array(bytes.subarray(part.firstByte, part.lastByte + 1)), timeout: 300_000 });
    const id = headers.get("etag")?.replace(/^"|"$/g, "");
    if (!id) throw new PublishError("retry", "LinkedIn could not receive the video.");
    uploadedPartIds.push(id);
  }
  // An earlier try may have sent them with another copy of the video, so the name of this one is part of the step.
  if (cover) {
    await beside.step(`cover ${video}`, "Your cover is missing", async () => {
      if (!thumbnailUploadUrl) throw new PublishError("fatal", "LinkedIn gave no place for it.");
      await ctx.http(thumbnailUploadUrl, { method: "PUT", headers: { authorization, "content-type": "application/octet-stream", "media-type-family": "STILLIMAGE" }, body: new Uint8Array(await cover.read()), timeout: 180_000 });
    }, [3_000]);
  }
  if (captions) {
    await beside.step(`captions ${video}`, "The subtitles are missing", async () => {
      if (!captionsUploadUrl) throw new PublishError("fatal", "LinkedIn gave no place for them.");
      const form = new FormData();
      form.set("metadata", JSON.stringify({ format: "SRT", formattedForEasyReader: false, largeText: false, source: "USER_PROVIDED", locale: { variant: "AMERICAN", country: "US", language: "EN" }, transcriptType: "CLOSED_CAPTION" }));
      form.set("file", new Blob([toSrt(captions)], { type: "text/plain" }), "captions.srt");
      await ctx.http(captionsUploadUrl, { method: "POST", headers: { authorization }, body: form, timeout: 180_000 });
    }, [3_000]);
  }
  await ask(ctx, "videos?action=finalizeUpload", { json: { finalizeUploadRequest: { video, uploadToken, uploadedPartIds } } });
  return video;
}

/** Finds out about a broken file before the post goes out. A key for a personal profile may not look, and then LinkedIn decides alone. */
async function settled(ctx: ConnectorCtx, kind: Kind, id: string, file: MediaFile): Promise<void> {
  for (let wait = 1_000, spent = 0; spent < 90_000; spent += wait, wait = Math.min(wait * 2, 15_000)) {
    await ctx.sleep(wait);
    const now = await ask(ctx, `${kind}/${enc(id)}`).then((r) => r.json<{ status?: string }>().status, (e: unknown) => {
      if (refused(e, 403)) return "AVAILABLE";
      throw e;
    });
    if (now === "AVAILABLE") return;
    if (now === "PROCESSING_FAILED") throw new PublishError("fatal", `LinkedIn could not read ${file.name}.${kind === "videos" ? " Use an MP4 of at least 3 seconds with H.264 video and AAC sound." : kind === "documents" ? " A PDF may have at most 300 pages, and no password." : ""}`);
  }
  // LinkedIn also takes a post whose video is not ready, and shows it as soon as it is.
}

const link = (id: string) => `https://www.linkedin.com/feed/update/${id}/`;

const poll = (o: Options, text: string) => ({
  poll: {
    question: words(o, "question") || text.slice(0, 140), options: names(o, "poll").map((t) => ({ text: t })),
    settings: { duration: words(o, "pollDays") || "SEVEN_DAYS", voteSelectionType: "SINGLE_VOTE", isVoterVisibleToAuthor: true },
  },
});

async function send(ctx: ConnectorCtx, author: string, post: Outgoing, look: boolean): Promise<Published> {
  const o = chosen(post);
  const beside = new Beside(ctx);
  const title = words(o, "title");
  const video = post.media.find((m) => m.mime.startsWith("video/"));
  if (video && post.media.length > 1) throw new PublishError("fatal", "LinkedIn shows a video only on its own. Remove the other files.");
  const files: { id: string; altText?: string; title?: string }[] = [];
  const kind = post.paper ? "documents" : video ? "videos" : "images";
  const sources = post.paper ? [post.paper] : post.media;
  if (post.paper) files.push({ id: await putPaper(ctx, author, post.paper), title: title || post.paper.name });
  else if (video) files.push({ id: await putVideo(ctx, author, video, beside, post), ...(title && { title }) });
  else for (const m of post.media) files.push({ id: await putPicture(ctx, author, m), ...(m.alt && { altText: m.alt.slice(0, 4_086) }) });
  if (look) for (const [i, f] of files.entries()) await settled(ctx, kind, f.id, sources[i]!);
  try {
    const { headers } = await ask(ctx, "posts", {
      commit: true,
      json: {
        author, commentary: toLittle(post.text.trim()), visibility: words(o, "visibility") || "PUBLIC",
        distribution: { feedDistribution: "MAIN_FEED", targetEntities: [], thirdPartyDistributionChannels: [] },
        ...(files.length && { content: files.length > 1 ? { multiImage: { images: files } } : { media: files[0] } }),
        ...(!files.length && names(o, "poll").length && { content: poll(o, post.text.trim()) }),
        lifecycleState: "PUBLISHED", isReshareDisabledByAuthor: o.reshare === false,
      },
    });
    const id = headers.get("x-restli-id") ?? undefined;
    return { id, url: id && link(id), note: beside.note };
  } catch (e) {
    if (!(e instanceof PublishError)) throw e;
    // The answer to the first try got lost. LinkedIn now refuses the second one, and names the post it already has.
    const twin = ctx.state.lost ? /duplicate/i.test(e.said ?? "") && /urn:li:(?:share|ugcPost):\d+/.exec(e.said!)?.[0] : undefined;
    if (twin) return { id: twin, url: link(twin) };
    if (e.kind === "unknown") {
      ctx.state.lost = true;
      ctx.saveState();
    }
    throw e;
  }
}

async function change(ctx: ConnectorCtx, id: string, o: Parameters<typeof ask>[2]): Promise<Changed> {
  try {
    await ask(ctx, `posts/${enc(id)}`, o);
    return "done";
  } catch (e) {
    if (refused(e, 404)) return "gone";
    throw e;
  }
}

/** Makes room for a picture that never comes. Nobody sees it, and it shows whether the key may post. */
async function mayPost(ctx: ConnectorCtx, owner: string, permission: string): Promise<void> {
  await start(ctx, "images", owner).catch((e: unknown) => {
    if (!refused(e, 403)) throw e;
    throw new PublishError("fatal", `This key may not post. Make a new one and tick ${permission} too.${e.said && ` LinkedIn said: ${e.said}`}`);
  });
}

/** While connecting, a key that does not work is one that was just typed in. */
async function fresh<T>(work: Promise<T>): Promise<T> {
  return work.catch((e: unknown) => {
    if (refused(e, 401)) throw new PublishError("fatal", "LinkedIn does not accept this key. Copy the whole key again, or make a new one.");
    throw e;
  });
}
const ends = (ctx: ConnectorCtx) => String(ctx.now() + LINKEDIN_KEY_DAYS * DAY);

async function whose(ctx: ConnectorCtx): Promise<{ id: string; name: string }> {
  const read = async (path: string) => {
    const reply = await ctx.http(`${API}/v2/${path}`, { headers: { authorization: `Bearer ${ctx.creds.token}` }, accept: REFUSALS });
    if (reply.status >= 400) throw explain(ctx, reply);
    return reply.json<{ sub?: string; name?: string; id?: string; localizedFirstName?: string; localizedLastName?: string }>();
  };
  try {
    // An app for company pages cannot have the first way, but has the second.
    const me = await read("userinfo").catch((e: unknown) => (refused(e, 403) ? read("me") : Promise.reject(e)));
    const id = me.sub ?? me.id;
    if (id) return { id, name: me.name || [me.localizedFirstName, me.localizedLastName].filter(Boolean).join(" ") || "LinkedIn profile" };
  } catch (e) {
    if (!refused(e, 403)) throw e;
  }
  throw new PublishError("fatal", "This key does not say whose profile it is for. Make a new one and tick openid and profile too.");
}

const limits: Limits = { text: 3_000, media: 20, mediaTypes: [...FITS.linkedin!.types, "video/mp4"], mediaSize: FITS.linkedin!.size, videoSize: 50_000_000, videoAlone: true, pixels: 36_000_000 };
const TOKEN = { key: "token", label: "Access token", type: "secret", required: true } as const;

/** What both kinds of LinkedIn account do in the same way. */
const both = {
  wizard: "linkedin",
  limits,
  hosts: () => ["api.linkedin.com", "www.linkedin.com"],
  edit: (ctx, post, { text }) => change(ctx, post.id, { method: "POST", act: "PARTIAL_UPDATE", json: { patch: { $set: { commentary: toLittle(text.trim()) } } } }),
  remove: (ctx, post) => change(ctx, post.id, { method: "DELETE", act: "DELETE" }),
  ways: ({ options }) => (names(options ?? {}, "poll").length ? { edit: { by: "no", note: "Nobody can change a LinkedIn post that has a poll." } } : {}),
} satisfies Partial<Connector>;

const person = (ctx: ConnectorCtx) => `urn:li:person:${ctx.creds.person}`;

export const linkedin: Connector = {
  ...both,
  network: "linkedin",
  name: "LinkedIn profile",
  description: "Posts to your own LinkedIn profile: text, up to 20 pictures, a video, a PDF or a poll.",
  identity: ["person"],
  fields: [TOKEN],
  guide: ["Follow the steps to create a free LinkedIn app.", "Make a key there and paste it here."],
  login: async (ctx) => ({ token: ctx.creds.token!, person: (await fresh(whose(ctx))).id, until: ends(ctx) }),
  async verify(ctx) {
    const { name } = await whose(ctx);
    await mayPost(ctx, person(ctx), "w_member_social");
    return { label: name };
  },
  publish: (ctx, post) => send(ctx, person(ctx), post, false),
};

interface Page { urn: string; name: string; short: string }
const page = (ctx: ConnectorCtx) => ctx.creds.org!;

/** The company pages on which this person may post. */
async function pages(ctx: ConnectorCtx): Promise<string[]> {
  const reply = await ask(ctx, "organizationAcls?q=roleAssignee&state=APPROVED&count=100").catch((e: unknown) => {
    if (!refused(e, 403)) throw e;
    throw new PublishError("fatal", `This key cannot see your company pages. Make a new one with these permissions: ${LINKEDIN_PAGE_SCOPES.join(", ")}.${e.said && ` LinkedIn said: ${e.said}`}`);
  });
  const { elements = [] } = reply.json<{ elements?: { role?: string; organization?: string; organizationTarget?: string }[] }>();
  const found = elements.filter((e) => /^(ADMINISTRATOR|CONTENT_ADMIN(ISTRATOR)?)$/.test(e.role ?? "")).map((e) => e.organization ?? e.organizationTarget ?? "");
  return [...new Set(found)].filter((urn) => /^urn:li:organization:\d+$/.test(urn));
}

async function about(ctx: ConnectorCtx, urn: string): Promise<Page> {
  const o = (await ask(ctx, `organizations/${urn.split(":").at(-1)}`)).json<{ localizedName?: string; vanityName?: string }>();
  return { urn, name: o.localizedName ?? `Page ${urn.split(":").at(-1)}`, short: o.vanityName ?? "" };
}

async function choose(ctx: ConnectorCtx): Promise<Page> {
  const list = await Promise.all((await pages(ctx)).map((urn) => about(ctx, urn)));
  if (!list.length) throw new PublishError("fatal", "LinkedIn shows no company page on which this key may post. Make the key while you are signed in as an admin of the page.");
  // People also paste the address of the page.
  const wanted = (ctx.creds.page ?? "").replace(/^.*linkedin\.com\/company\//i, "").replace(/[/?#].*$/, "").toLowerCase();
  const hit = wanted ? list.find((p) => [p.name.toLowerCase(), p.short.toLowerCase(), p.urn.split(":").at(-1)].includes(wanted)) : list.length === 1 ? list[0] : undefined;
  if (hit) return hit;
  throw new PublishError("fatal", `${wanted ? `This key cannot post to a page called “${ctx.creds.page}”. It can post to` : "This key can post to several company pages"}: ${list.map((p) => p.name).join(", ")}. Type the name of the one you want.`);
}

interface Stats { impressionCount?: number; uniqueImpressionsCount?: number; clickCount?: number; likeCount?: number; commentCount?: number; shareCount?: number }
const statsAddress = (ctx: ConnectorCtx, more: string) => `organizationalEntityShareStatistics?q=organizationalEntity&organizationalEntity=${enc(page(ctx))}&${more}`;
/** Likes go below zero when somebody takes back a like that came from an advert. */
const inNumbers = (s: Stats): Numbers => ({ views: s.impressionCount ?? 0, likes: Math.max(0, s.likeCount ?? 0), comments: s.commentCount ?? 0, shares: s.shareCount ?? 0, clicks: s.clickCount ?? 0 });

async function pageNumbers(ctx: ConnectorCtx, ids: string[]): Promise<Reading[]> {
  const found = new Map<string, Stats>();
  for (const [kind, list] of [["share", "shares"], ["ugcPost", "ugcPosts"]] as const) {
    const own = ids.filter((id) => id.startsWith(`urn:li:${kind}:`));
    if (!own.length) continue;
    const { elements = [] } = (await ask(ctx, statsAddress(ctx, `${list}=List(${own.map(enc).join(",")})`))).json<{ elements?: { share?: string; ugcPost?: string; totalShareStatistics?: Stats }[] }>();
    for (const e of elements) if (e[kind] && e.totalShareStatistics) found.set(e[kind], e.totalShareStatistics);
  }
  const out: Reading[] = [];
  for (const id of ids) {
    const s = found.get(id);
    if (s) {
      out.push({ numbers: { ...inNumbers(s), viewers: s.uniqueImpressionsCount ?? 0 } });
      continue;
    }
    // LinkedIn leaves out posts that nobody has seen yet, and deleted ones too.
    out.push(await ask(ctx, `posts/${enc(id)}`).then((): Reading => ({ numbers: { ...inNumbers({}), viewers: 0 } }), (e: unknown): Reading => {
      if (refused(e, 404)) return { numbers: {}, gone: true };
      if (refused(e, 403)) return { numbers: {}, note: "LinkedIn has no numbers for this post yet." };
      throw e;
    }));
  }
  return out;
}

async function pageAccount(ctx: ConnectorCtx): Promise<AccountReading> {
  const { firstDegreeSize } = (await ask(ctx, `networkSizes/${enc(page(ctx))}?edgeType=COMPANY_FOLLOWED_BY_MEMBER`)).json<{ firstDegreeSize?: number }>();
  const { elements = [] } = (await ask(ctx, statsAddress(ctx, `timeIntervals=(timeRange:(start:${ctx.now() - 28 * DAY},end:${ctx.now()}),timeGranularityType:DAY)`))).json<{ elements?: { totalShareStatistics?: Stats }[] }>();
  const sum = (key: keyof Stats) => elements.reduce((n, e) => n + (e.totalShareStatistics?.[key] ?? 0), 0);
  return {
    now: { followers: firstDegreeSize },
    recent: inNumbers({ impressionCount: sum("impressionCount"), likeCount: sum("likeCount"), commentCount: sum("commentCount"), shareCount: sum("shareCount"), clickCount: sum("clickCount") }),
  };
}

export const linkedinPage: Connector = {
  ...both,
  network: "linkedin-page",
  name: "LinkedIn page",
  description: "Posts to the LinkedIn page of your company. LinkedIn has to approve your organisation first.",
  identity: ["org"],
  fields: [{ key: "page", label: "Company page", type: "text", help: "Only if you manage several." }, TOKEN],
  guide: ["Follow the steps to ask LinkedIn for access.", "Make a key there and paste it here."],
  login: async (ctx) => ({ token: ctx.creds.token!, org: (await fresh(choose(ctx))).urn, until: ends(ctx) }),
  async verify(ctx) {
    if (!(await pages(ctx)).includes(page(ctx))) throw new PublishError("fatal", "You may no longer post on this company page. Ask an admin of the page to make you one again.");
    await mayPost(ctx, page(ctx), "w_organization_social");
    return { label: (await about(ctx, page(ctx))).name };
  },
  publish: (ctx, post) => send(ctx, page(ctx), post, true),
  numbers: pageNumbers,
  numbersAtOnce: 20,
  account: pageAccount,
  measures: {
    post: ["views", "viewers", "likes", "comments", "shares", "clicks"],
    words: { likes: "Reactions", shares: "Reposts" },
    silent: "LinkedIn does not tell programs how often a post was saved, or sent on in a message.",
  },
};
