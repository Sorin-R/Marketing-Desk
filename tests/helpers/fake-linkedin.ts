/**
 * A small LinkedIn that keeps to the rules in its documentation of December 2026: versions that end, keys that may do
 * only what they were made for, two steps for every file, and a text format in which some signs are commands.
 */
export interface FakeLinkedIn {
  fetch: typeof fetch;
  /** Every request, without its key. */
  log: string[];
  posts: { id: string; author: string; text: string; tags: string[]; files: { id: string; alt?: string; title?: string }[]; more?: { visibility: string; reshare: boolean; poll?: any } }[];
  onRequest: (method: string, path: string) => Response | Error | undefined;
  /** Keys that work, and what each one may do. */
  keys: Map<string, string[]>;
  /** The versions that LinkedIn still answers. */
  versions: string[];
  pages: { id: string; name: string; short: string; role: string }[];
  stats: Record<string, Record<string, number>>;
  /** What the page did on each day. */
  days: Record<string, number>[];
  followers: number;
  /** How often LinkedIn says that it is still working on a file. */
  slow: number;
  /** The size of every file that arrived. */
  files: Map<string, { size: number; ready: boolean; cover?: number; captions?: { about: any; text: string } }>;
  /** LinkedIn does not take what belongs to a video. */
  noExtras: boolean;
}

export const PROFILE_KEY = "AQXprofileKeyForTests0001";
export const PAGE_KEY = "AQXpageKeyForTests0002";
export const ME = "yrZCpj2Z12";
const PART = 4_194_304;

/** What readers see. An unknown command ends the text, as on the real LinkedIn. */
export function readLittle(text: string): { shown: string; tags: string[] } {
  let shown = "";
  const tags: string[] = [];
  for (let i = 0; i < text.length; ) {
    const tag = /^\{hashtag\|\\#\|((?:\\.|[^|{}@[\]()<>#\\*_~])+)\}/.exec(text.slice(i));
    if (tag) {
      const word = tag[1]!.replace(/\\(.)/g, "$1");
      tags.push(word);
      shown += `#${word}`;
      i += tag[0].length;
    } else if (text[i] === "\\") {
      shown += text[i + 1] ?? "";
      i += 2;
    } else if ("|{}@[]()<>#*_~".includes(text[i]!)) break;
    else shown += text[i++];
  }
  return { shown, tags };
}

const no = (status: number, code: string, message: string) => Response.json({ status, serviceErrorCode: 100, code, message }, { status });

export function fakeLinkedIn(): FakeLinkedIn {
  let next = 7_000_000_000;
  const uploads = new Map<string, { urn: string; from: number; to: number; tag: string }>();
  const extras = new Map<string, { cover?: number; captions?: { about: any; text: string } }>();
  const media = new Map<string, { owner: string; size: number; parts: string[]; got: Set<string>; done: boolean; checks: number; bytes: number }>();
  const t: FakeLinkedIn = {
    log: [], posts: [], onRequest: () => undefined, versions: ["202611", "202612"], stats: {}, days: [], followers: 340, slow: 0, noExtras: false,
    keys: new Map([[PROFILE_KEY, ["openid", "profile", "w_member_social"]], [PAGE_KEY, ["rw_organization_admin", "w_organization_social", "r_organization_social", "r_basicprofile", "w_member_social"]]]),
    pages: [{ id: "2414183", name: "Corner Kitchen Ltd", short: "corner-kitchen", role: "ADMINISTRATOR" }],
    files: new Map(),
    fetch: (async (input: string | URL, init: RequestInit = {}) => {
      const url = new URL(input);
      const method = init.method ?? "GET";
      t.log.push(`${method} ${url.pathname}${url.search}`);
      const special = t.onRequest(method, url.pathname);
      if (special instanceof Error) throw special;
      return special ?? (await extra(url, method, new Headers(init.headers), init.body)) ?? answer(url, method, new Headers(init.headers), init.body);
    }) as typeof fetch,
  };

  /** The cover and the subtitles of a video that is on its way. */
  async function extra(url: URL, method: string, headers: Headers, body: unknown): Promise<Response | undefined> {
    const [, what, name] = /^\/dms-uploads\/(cover|captions)\/(.+)$/.exec(url.pathname) ?? [];
    if (!what) return;
    const urn = `urn:li:video:${name}`;
    if (t.noExtras || !t.keys.has((headers.get("authorization") ?? "").replace(/^Bearer /, ""))) return new Response("", { status: 400 });
    const f = (extras.get(urn) ?? extras.set(urn, {}).get(urn))!;
    if (what === "cover") {
      if (method !== "PUT" || headers.get("media-type-family") !== "STILLIMAGE" || !(body instanceof Uint8Array)) return new Response("", { status: 400 });
      f.cover = body.length;
      return new Response(null, { status: 201 });
    }
    const about = JSON.parse(String((body as FormData).get("metadata")));
    const file = (body as FormData).get("file");
    if (method !== "POST" || about.format !== "SRT" || about.locale.language !== "EN" || !(file instanceof File)) return new Response("", { status: 400 });
    f.captions = { about, text: await file.text() };
    return new Response(null, { status: 201 });
  }

  function answer(url: URL, method: string, headers: Headers, body: unknown): Response {
    if (url.host === "www.linkedin.com") return receive(url, method, headers, body);
    if (url.host !== "api.linkedin.com") throw new Error(`Not LinkedIn: ${url.host}`);
    const scopes = t.keys.get((headers.get("authorization") ?? "").replace(/^Bearer /, ""));
    // The key is looked at before anything else (seen on 24 December 2026).
    if (!scopes) return no(401, "INVALID_ACCESS_TOKEN", "Invalid access token");
    const may = (scope: string) => scopes.includes(scope);
    const denied = (what: string) => no(403, "ACCESS_DENIED", `Not enough permissions to access: ${what}`);
    if (url.pathname === "/v2/userinfo") return may("openid") && may("profile") ? Response.json({ sub: ME, name: "Ana Pop", given_name: "Ana", family_name: "Pop" }) : denied("userinfo.GET.NO_VERSION");
    if (url.pathname === "/v2/me") return may("r_basicprofile") ? Response.json({ id: ME, localizedFirstName: "Ana", localizedLastName: "Pop" }) : denied("me.GET.NO_VERSION");

    const v = headers.get("linkedin-version");
    if (!v) return no(400, "VERSION_MISSING", "A version must be present. Please specify a version by adding the LinkedIn-Version header.");
    if (!t.versions.includes(v)) return no(426, "NONEXISTENT_VERSION", `Requested version ${v} is not active`);
    if (headers.get("x-restli-protocol-version") !== "2.0.0") return no(400, "ILLEGAL_ARGUMENT", "Wrong protocol version");
    const [, , kind = "", raw = ""] = url.pathname.split("/");
    const id = decodeURIComponent(raw);
    const q = url.searchParams;
    const json = typeof body === "string" ? JSON.parse(body) : undefined;
    const org = (urn: string) => t.pages.find((p) => urn === `urn:li:organization:${p.id}`);
    const mayWrite = (owner: string) => (owner === `urn:li:person:${ME}` ? may("w_member_social") : may("w_organization_social") && /ADMIN/.test(org(owner)?.role ?? ""));

    const some = { images: "image", videos: "video", documents: "document" }[kind];
    if (some && method === "POST") {
      const step = q.get("action");
      if (step === "finalizeUpload" && kind === "videos") {
        const f = json.finalizeUploadRequest;
        const m = media.get(f.video);
        if (!m || JSON.stringify(f.uploadedPartIds) !== JSON.stringify(m.parts) || m.got.size !== m.parts.length) return no(400, "INVALID_PARTS", "The uploaded parts do not match");
        m.done = true;
        t.files.set(f.video, { size: m.bytes, ready: false, ...extras.get(f.video) });
        return Response.json({});
      }
      const r = json.initializeUploadRequest;
      if (!mayWrite(r.owner)) return denied(`${kind}.ACTION.initializeUpload.${v}`);
      const urn = `urn:li:${some}:C5${next++}`;
      const size: number = r.fileSizeBytes ?? 0;
      if (kind === "videos" && !size) return no(400, "MISSING_FIELD", "fileSizeBytes is required");
      const count = kind === "videos" ? Math.ceil(size / PART) : 1;
      const parts = Array.from({ length: count }, (_, i) => {
        const address = `https://www.linkedin.com/dms-uploads/${urn.split(":").at(-1)}/${i}?ca=vector_ads&sync=0&ut=${next++}`;
        const part = { urn, from: i * PART, to: Math.min(size, (i + 1) * PART) - 1, tag: `/ambry-video/signedId/${urn}-${i}.bin` };
        uploads.set(address, part);
        return { uploadUrl: address, firstByte: part.from, lastByte: part.to, tag: part.tag };
      });
      media.set(urn, { owner: r.owner, size, parts: parts.map((p) => p.tag), got: new Set(), done: false, checks: 0, bytes: 0 });
      const beside = (what: string) => `https://www.linkedin.com/dms-uploads/${what}/${urn.split(":").at(-1)}`;
      return Response.json({ value: kind !== "videos" ? { uploadUrlExpiresAt: 1, uploadUrl: parts[0]!.uploadUrl, [some]: urn } : { uploadUrlsExpireAt: 1, video: urn, uploadToken: "", ...(r.uploadThumbnail && { thumbnailUploadUrl: beside("cover") }), ...(r.uploadCaptions && { captionsUploadUrl: beside("captions") }), uploadInstructions: parts.map(({ tag: _, ...p }) => p) } });
    }
    if (some && method === "GET") {
      if (!may("w_organization_social")) return denied(`${kind}.GET.${v}`);
      const m = media.get(id);
      if (!m) return no(404, "NOT_FOUND", "Could not find entity");
      const ready = m.done && m.checks++ >= t.slow;
      return Response.json({ id, owner: m.owner, status: !m.done ? "WAITING_UPLOAD" : m.bytes === 13 ? "PROCESSING_FAILED" : ready ? "AVAILABLE" : "PROCESSING" });
    }

    if (kind === "posts" && method === "POST" && !id) {
      if (!mayWrite(json.author)) return denied(`posts.CREATE.${v}`);
      if (json.lifecycleState !== "PUBLISHED" || !(json.author.includes(":person:") ? ["PUBLIC", "CONNECTIONS"] : ["PUBLIC"]).includes(json.visibility) || json.distribution?.feedDistribution !== "MAIN_FEED") return no(400, "MISSING_FIELD", "A required field is missing");
      const { shown, tags } = readLittle(json.commentary);
      if (shown.length > 3_000) return no(400, "FIELD_LENGTH_TOO_LONG", "commentary length exceeds the allowed maximum");
      const c = json.content ?? {};
      if (c.multiImage && (c.multiImage.images.length < 2 || c.multiImage.images.length > 20)) return no(400, "INVALID_VALUE", "multiImage takes 2 to 20 images");
      const p = c.poll;
      if (p && (!p.question || p.question.length > 140 || p.options.length < 2 || p.options.length > 4 || p.options.some((x: any) => !x.text || x.text.length > 30) || !/^(ONE_DAY|THREE_DAYS|SEVEN_DAYS|FOURTEEN_DAYS)$/.test(p.settings.duration))) return no(400, "INVALID_VALUE", "The poll is not valid");
      const files: { id: string; altText?: string; title?: string }[] = c.multiImage?.images ?? (c.media ? [c.media] : []);
      if (files.some((f) => !media.get(f.id)?.done || media.get(f.id)!.owner !== json.author)) return no(400, "INVALID_URN_ID", "The media asset does not belong to the author or was not uploaded");
      const twin = t.posts.find((p) => p.author === json.author && p.text === shown && !files.length && !p.files.length);
      if (twin) return no(422, "UNPROCESSABLE_ENTITY", `Content is a duplicate of ${twin.id}`);
      const urn = `urn:li:${files.length ? "ugcPost" : "share"}:${next++}`;
      t.posts.push({ id: urn, author: json.author, text: shown, tags, files: files.map((f) => ({ id: f.id, alt: f.altText, ...(f.title && { title: f.title }) })), more: { visibility: json.visibility, reshare: !json.isReshareDisabledByAuthor, ...(p && { poll: p }) } });
      return new Response(null, { status: 201, headers: { "x-restli-id": urn } });
    }
    if (kind === "posts" && id) {
      const p = t.posts.find((x) => x.id === id);
      if (method === "GET") return !may("r_organization_social") ? denied(`posts.GET.${v}`) : p ? Response.json({ id, author: p.author, commentary: p.text }) : no(404, "NOT_FOUND", "Post not found");
      const act = headers.get("x-restli-method");
      if (method === "DELETE" && act === "DELETE") {
        if (p && !mayWrite(p.author)) return denied(`posts.DELETE.${v}`);
        t.posts = t.posts.filter((x) => x !== p);
        // LinkedIn says the same when the post was gone already.
        return new Response(null, { status: 204 });
      }
      if (method === "POST" && act === "PARTIAL_UPDATE") {
        if (!p) return no(404, "NOT_FOUND", "Post not found");
        if (!mayWrite(p.author)) return denied(`posts.PARTIAL_UPDATE.${v}`);
        const { shown, tags } = readLittle(json.patch.$set.commentary);
        Object.assign(p, { text: shown, tags });
        return new Response(null, { status: 204 });
      }
      return no(400, "ILLEGAL_ARGUMENT", "The header X-RestLi-Method is missing");
    }

    if (!may("rw_organization_admin")) return denied(`${kind}.${v}`);
    if (kind === "organizationAcls") return Response.json({ paging: {}, elements: t.pages.map((p) => ({ role: p.role, organization: `urn:li:organization:${p.id}`, roleAssignee: `urn:li:person:${ME}`, state: "APPROVED" })) });
    if (kind === "organizations") {
      const p = t.pages.find((x) => x.id === id);
      return p ? Response.json({ id: Number(p.id), localizedName: p.name, vanityName: p.short }) : no(404, "NOT_FOUND", "Could not find entity");
    }
    if (kind === "networkSizes" && org(id) && q.get("edgeType") === "COMPANY_FOLLOWED_BY_MEMBER") return Response.json({ firstDegreeSize: t.followers });
    if (kind === "organizationalEntityShareStatistics" && org(q.get("organizationalEntity") ?? "")) {
      const span = /^\?.*&timeIntervals=\(timeRange:\(start:(\d+),end:(\d+)\),timeGranularityType:DAY\)$/.exec(url.search);
      if (span) return Number(span[2]) - Number(span[1]) === 28 * 86_400_000 ? Response.json({ elements: t.days.map((d) => ({ totalShareStatistics: d })) }) : no(400, "ILLEGAL_ARGUMENT", "This test expects 28 days");
      for (const [list, field] of [["shares", "share"], ["ugcPosts", "ugcPost"]] as const) {
        const ids = new RegExp(`[?&]${list}=List\\(([^)]*)\\)`).exec(url.search)?.[1]?.split(",").map(decodeURIComponent);
        if (ids?.some((x) => !x.startsWith(`urn:li:${field}:`))) return no(400, "INVALID_URN_TYPE", "Wrong kind of post");
        // Posts without any numbers are left out.
        if (ids) return Response.json({ elements: ids.filter((x) => t.stats[x]).map((x) => ({ [field]: x, totalShareStatistics: t.stats[x] })) });
      }
    }
    return no(404, "RESOURCE_NOT_FOUND", `No virtual resource found for ${url.pathname}`);
  }

  function receive(url: URL, method: string, headers: Headers, body: unknown): Response {
    const part = uploads.get(url.href);
    if (!part || method !== "PUT" || !(body instanceof Uint8Array)) return new Response("<html>", { status: 404 });
    const m = media.get(part.urn)!;
    const video = part.urn.includes(":video:");
    if (!video && !t.keys.has((headers.get("authorization") ?? "").replace(/^Bearer /, ""))) return new Response("", { status: 401 });
    if (video && (headers.has("authorization") || body.length !== part.to - part.from + 1)) return new Response("", { status: 400 });
    m.bytes += body.length;
    m.got.add(part.tag);
    if (!video) {
      m.done = true;
      t.files.set(part.urn, { size: m.bytes, ready: true });
    }
    return new Response(null, { status: video ? 200 : 201, headers: video ? { etag: `"${part.tag}"` } : {} });
  }
  return t;
}
