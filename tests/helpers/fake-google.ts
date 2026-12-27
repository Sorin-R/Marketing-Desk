export interface FakeReview { id: string; who: string; stars: number; text?: string; at: number; changed?: number; reply?: { text: string; at: number; state?: string; rule?: string } }
export interface FakePost { id: string; summary: string; topicType: string; callToAction?: { actionType: string; url: string }; media?: { mediaFormat: string; sourceUrl: string }[]; state: string }
const STARS = ["", "ONE", "TWO", "THREE", "FOUR", "FIVE"];
export const GOOGLE_APP = { id: "123-abc.apps.googleusercontent.com", secret: "GOCSPX-invented-secret" };
export const PLACE = "accounts/11/locations/22";

/** A pretend Google with one business owner, two groups and their reviews. It checks what a program has to send. */
export interface FakeGoogle {
  fetch: typeof fetch;
  reviews: FakeReview[];
  posts: FakePost[];
  log: string[];
  /** Google has said yes to the project. */
  approved: boolean;
  /** The service that is not switched on. */
  off: string;
  verified: boolean;
  places: boolean;
  /** So many reviews come at once. */
  part: number;
  /** What becomes of the next post, and of the next answer. */
  postState: string;
  replyState: string;
  onRequest: (method: string, url: URL) => Response | "drop" | undefined;
}
export function fakeGoogle(now: () => number): FakeGoogle {
  const g: FakeGoogle = {
    reviews: [], posts: [], log: [], approved: true, off: "", verified: true, places: true, part: 50, postState: "LIVE", replyState: "PENDING", onRequest: () => undefined,
    fetch: (async (input: string | URL, init: RequestInit = {}) => {
      const url = new URL(input), method = init.method ?? "GET";
      g.log.push(`${method} ${url.host}${url.pathname}`);
      const no = (status: number, message: string, more: object = {}) => Response.json({ error: { code: status, message, status: "X", ...more } }, { status });
      const special = g.onRequest(method, url);
      if (special === "drop") throw new TypeError("fetch failed", { cause: { code: "ECONNRESET" } });
      if (special) return special;
      if (url.href === "https://oauth2.googleapis.com/token") {
        const form = new URLSearchParams(String(init.body));
        if (form.get("client_secret") !== GOOGLE_APP.secret) return Response.json({ error: "invalid_client", error_description: "The OAuth client was not found." }, { status: 401 });
        if (form.get("grant_type") === "authorization_code" && (form.get("code") !== "good-code" || !form.get("code_verifier"))) return Response.json({ error: "invalid_grant" }, { status: 400 });
        return Response.json({ access_token: "ya29.invented", refresh_token: "1//invented", expires_in: 3599 });
      }
      if (new Headers(init.headers).get("authorization") !== "Bearer ya29.invented") return no(401, "Request had invalid authentication credentials.");
      if (!g.approved) return no(429, "Quota exceeded for quota metric 'Requests' and limit 'Requests per minute' of service.", { status: "RESOURCE_EXHAUSTED", details: [{ reason: "RATE_LIMIT_EXCEEDED", metadata: { quota_limit_value: "0", service: url.host } }] });
      if (g.off === url.host) return no(403, `The API has not been used in project 5 before or it is disabled.`, { status: "PERMISSION_DENIED", details: [{ reason: "SERVICE_DISABLED", metadata: { service: url.host } }] });
      const body = init.body ? JSON.parse(String(init.body)) : null;
      const time = (t: number) => new Date(t).toISOString();
      const target = `${url.host}${url.pathname}`;
      if (target === "mybusinessaccountmanagement.googleapis.com/v1/accounts") return Response.json({ accounts: [{ name: "accounts/11", accountName: "Corner Kitchen Group" }, { name: "accounts/12", accountName: "Partners" }] });
      if (/^mybusinessbusinessinformation\.googleapis\.com\/v1\/accounts\/\d+\/locations$/.test(target)) {
        if (!url.searchParams.get("readMask")) return no(400, "readMask is required.");
        // The same business is in both groups.
        return Response.json(g.places ? { locations: [{ name: "locations/22", title: "Corner Kitchen", storefrontAddress: { addressLines: ["1 Soup Street"], locality: "London" } }, ...(url.pathname.includes("/11/") ? [{ name: "locations/23", title: "Corner Bakery" }] : [])] } : {});
      }
      if (target === "mybusinessbusinessinformation.googleapis.com/v1/locations/22") return Response.json({ name: "locations/22", title: "Corner Kitchen", metadata: { mapsUri: "https://maps.google.com/maps?cid=1" } });
      if (target === "mybusinessbusinessinformation.googleapis.com/v1/locations/23") return Response.json({ name: "locations/23", title: "Corner Bakery" });
      const api = "mybusiness.googleapis.com/v4/";
      if (target === `${api}accounts/11/locations/23/reviews`) return Response.json({});
      if (!target.startsWith(`${api}${PLACE}/`)) return no(404, "Requested entity was not found.");
      const rest = target.slice(api.length + PLACE.length + 1);
      const show = (r: FakeReview) => ({
        name: `${PLACE}/reviews/${r.id}`, reviewId: r.id, reviewer: r.who ? { displayName: r.who } : { displayName: "A Google user", isAnonymous: true }, starRating: STARS[r.stars], ...(r.text && { comment: r.text }),
        createTime: time(r.at), updateTime: time(r.changed ?? r.at), reviewReplyUrl: `https://search.google.com/local/reviews?id=${r.id}`,
        ...(r.reply && { reviewReply: { comment: r.reply.text, updateTime: time(r.reply.at), reviewReplyState: r.reply.state ?? "APPROVED", ...(r.reply.rule && { policyViolation: r.reply.rule }) } }),
      });
      if (rest === "reviews") {
        if (!g.verified) return no(400, "The location is not verified.", { status: "FAILED_PRECONDITION" });
        if (Number(url.searchParams.get("pageSize")) > 50) return no(400, "pageSize is at most 50.");
        const list = g.reviews.toSorted((a, b) => (b.changed ?? b.at) - (a.changed ?? a.at)), from = Number(url.searchParams.get("pageToken") ?? 0);
        const part = list.slice(from, from + g.part);
        return Response.json({ ...(part.length && { reviews: part.map(show) }), totalReviewCount: list.length, ...(from + g.part < list.length && { nextPageToken: String(from + g.part) }) });
      }
      const reply = /^reviews\/([^/]+)\/reply$/.exec(rest);
      if (reply && method === "PUT") {
        const r = g.reviews.find((x) => x.id === reply[1]);
        if (!r) return no(404, "Requested entity was not found.");
        if (typeof body?.comment !== "string" || Buffer.byteLength(body.comment) > 4096) return no(400, "comment is invalid.");
        r.reply = { text: body.comment, at: now(), state: g.replyState };
        return Response.json(show(r).reviewReply);
      }
      const answer = (p: FakePost) => Response.json({ ...p, name: `${PLACE}/localPosts/${p.id}`, id: undefined, searchUrl: `https://local.google.com/place?use=posts&lpsid=${p.id}` });
      if (rest === "localPosts" && method === "POST") {
        const p: FakePost = { ...body, id: String(900 + g.posts.length), state: g.postState };
        g.posts.push(p);
        return answer(p);
      }
      const one = /^localPosts\/(\d+)$/.exec(rest), p = g.posts.find((x) => x.id === one?.[1]);
      if (!p) return no(404, "Requested entity was not found.");
      if (method === "GET") return answer(p);
      if (method === "DELETE") { g.posts.splice(g.posts.indexOf(p), 1); return Response.json({}); }
      if (method === "PATCH") {
        for (const k of (url.searchParams.get("updateMask") ?? "").split(",")) { if (body[k] === undefined) delete (p as any)[k]; else (p as any)[k] = body[k]; }
        return answer(p);
      }
      return no(400, "Unknown.");
    }) as typeof fetch,
  };
  return g;
}
