import type { Options } from "../../shared/options.ts";
import { BUSINESS_SCOPE } from "../../shared/signin.ts";
import { chosen, words } from "./beside.ts";
import type { HttpReply } from "./http.ts";
import { endsSoon, GOOGLE_KEYS_HOST, googleKeys, googleNo, googlePage, switchedOff } from "./google.ts";
import { quote } from "./oauth.ts";
import { type Changed, type Connector, type ConnectorCtx, type Outgoing, type Published, PublishError, type SeenComment } from "./types.ts";

/** Google spreads its business profiles over three services. Each has to be switched on. */
const REVIEWS = "https://mybusiness.googleapis.com/v4";
const ACCOUNTS = "https://mybusinessaccountmanagement.googleapis.com/v1";
const PLACES = "https://mybusinessbusinessinformation.googleapis.com/v1";
const SERVICES: Record<string, string> = { "mybusiness.googleapis.com": "Google My Business API", "mybusinessaccountmanagement.googleapis.com": "My Business Account Management API", "mybusinessbusinessinformation.googleapis.com": "My Business Business Information API" };
const REFUSALS = [400, 401, 403, 404, 409, 412, 429, 500, 502, 503, 504];
const DAY = 86_400_000;

class GoogleProblem extends PublishError {
  status: number;
  constructor(kind: PublishError["kind"], message: string, no: { status: number; reason: string; said: string }, retryAfter: number | null = null) {
    super(kind, message, retryAfter);
    this.status = no.status;
    this.code = no.reason;
    this.said = no.said;
  }
}

function explain(ctx: ConnectorCtx, reply: HttpReply, address: string, commit: boolean): GoogleProblem {
  const no = googleNo(ctx, reply);
  const { status, about } = no;
  const make = (kind: PublishError["kind"], message: string, after: number | null = null) => new GoogleProblem(kind, message, no, after);
  /** Nothing works before the owner has done something at Google. */
  const stuck = (message: string) => Object.assign(make("fatal", message), { stuck: true });
  if (status === 401) return Object.assign(make("fatal", "Google no longer accepts the saved sign-in. Open Channels, press Connect again and sign in once more."), { login: true });
  if (switchedOff(no)) return stuck(`The ${SERVICES[about.service ?? new URL(address).host] ?? "service"} is not switched on in your Google project. The guide under Connect shows where. After you switch it on, wait a few minutes.`);
  // Until Google has said yes to a project, it may ask exactly 0 times a minute.
  if (status === 429 && about.quota_limit_value === "0") return stuck("Google has not given your project permission yet. You ask for it with a form, and the answer comes by email. The guide under Connect shows the form.");
  if (status === 429) return make("retry", "Google asks to slow down. If this comes at every try, Google may not have given your project permission yet.", Number(reply.headers.get("retry-after")) * 1000 || null);
  if (status >= 500) return make(commit ? "unknown" : "retry", "Google has a problem on its side.");
  const tail = quote("Google", no.said);
  if (status === 403) return make("fatal", `Google does not allow this. The account that you signed in with has to be an owner or a manager of the business profile.${tail}`);
  return make("fatal", tail ? `Google refused this.${tail}` : `Google refused this without giving a reason (${status}).`);
}

async function ask(ctx: ConnectorCtx, address: string, o: Parameters<ConnectorCtx["http"]>[1] = {}): Promise<HttpReply> {
  const reply = await ctx.http(address, { ...o, accept: REFUSALS, headers: { authorization: `Bearer ${ctx.creds.token}`, ...o.headers } });
  if (reply.status >= 400) throw explain(ctx, reply, address, !!o.commit);
  return reply;
}
const gone = (e: unknown): "gone" => {
  if (e instanceof GoogleProblem && e.status === 404) return "gone";
  throw e;
};

interface Place { name: string; title?: string; storefrontAddress?: { addressLines?: string[]; locality?: string }; metadata?: { mapsUri?: string } }
/** Everything in a list that comes in parts. */
async function every<T>(ctx: ConnectorCtx, address: string, key: string, parts = 10): Promise<T[]> {
  const found: T[] = [];
  let next: string | undefined;
  do {
    const url = new URL(address);
    if (next) url.searchParams.set("pageToken", next);
    const page = (await ask(ctx, url.href)).json<Record<string, unknown>>();
    found.push(...((page[key] as T[] | undefined) ?? []));
    next = page.nextPageToken as string | undefined;
  } while (next && --parts > 0);
  return found;
}

/** The businesses that this account may look after. The same one can be in several groups. */
async function businesses(ctx: ConnectorCtx): Promise<{ who: string; list: { value: string; label: string }[] }> {
  const accounts = await every<{ name: string; accountName?: string }>(ctx, `${ACCOUNTS}/accounts?pageSize=20`, "accounts", 3);
  const list = new Map<string, { value: string; label: string }>();
  for (const a of accounts) {
    for (const p of await every<Place>(ctx, `${PLACES}/${a.name}/locations?pageSize=100&readMask=name,title,storefrontAddress`, "locations")) {
      if (!list.has(p.name)) list.set(p.name, { value: `${a.name}/${p.name}`, label: [p.title || "A business without a name", p.storefrontAddress?.addressLines?.[0], p.storefrontAddress?.locality].filter(Boolean).join(", ") });
    }
  }
  return { who: accounts[0]?.accountName || "your Google account", list: [...list.values()] };
}
const place = async (ctx: ConnectorCtx) => (await ask(ctx, `${PLACES}/${ctx.creds.place!.replace(/^accounts\/[^/]+\//, "")}?readMask=name,title,metadata`)).json<Place>();

interface Reply { comment?: string; updateTime?: string; reviewReplyState?: string; policyViolation?: string }
interface Review {
  name: string; reviewer?: { displayName?: string; isAnonymous?: boolean }; starRating?: string; comment?: string; createTime?: string; updateTime?: string;
  reviewReply?: Reply; reviewReplyUrl?: string; reviewMediaItems?: unknown[];
}
const STARS: Record<string, number> = { ONE: 1, TWO: 2, THREE: 3, FOUR: 4, FIVE: 5 };
const time = (t?: string) => (t ? Date.parse(t) || 0 : 0);

/** Google looks at every answer before people see it. New reasons may come, so the rest of them speak for themselves. */
function refused(r: Reply): string | undefined {
  if (r.reviewReplyState !== "REJECTED") return undefined;
  const reason = r.policyViolation ?? "", rule = reason.toLowerCase().replaceAll("_", " ");
  if (/ACCOUNT|LOCATION|OWNERSHIP|SUSPENSION|INELIGIBLE|PO_BOX|RESTRICTION/.test(reason)) return `Google does not show this answer, because something is wrong with the profile or the account: ${rule}. Look at business.google.com.`;
  return `Google does not show this answer${!reason || /UNSPECIFIED|GENERIC|ERROR/.test(reason) ? "" : `, because of this rule: ${rule}`}. Write it in other words and send it again.`;
}

function seen(r: Review): SeenComment[] {
  const stars = STARS[r.starRating ?? ""];
  const rating = stars ? `${"★".repeat(stars)}${"☆".repeat(5 - stars)} ${stars} of 5 stars` : "";
  const reply = r.reviewReply?.comment ? r.reviewReply : null;
  const changed = time(r.updateTime) || time(r.createTime);
  // Somebody who changes a review after the answer has something new to say.
  const at = reply && changed <= time(reply.updateTime) ? time(r.createTime) : changed;
  return [
    { id: r.name, author: r.reviewer?.isAnonymous ? "" : (r.reviewer?.displayName ?? ""), own: false, text: [rating, r.comment?.trim()].filter(Boolean).join("\n"), at, url: r.reviewReplyUrl, media: !!r.reviewMediaItems?.length },
    ...(reply ? [{ id: `${r.name}/reply`, parent: r.name, author: "", own: true, text: reply.comment!, at: Math.max(time(reply.updateTime), 1), refused: refused(reply) }] : []),
  ];
}

/** So many reviews are enough to answer. Google gives 50 at once, the latest first. */
const PAGES = 4;
async function reviews(ctx: ConnectorCtx): Promise<Review[]> {
  const address = `${REVIEWS}/${ctx.creds.place}/reviews?pageSize=50&orderBy=${encodeURIComponent("updateTime desc")}`;
  return (await every<Review>(ctx, address, "reviews", PAGES)).filter((r) => time(r.updateTime ?? r.createTime) > ctx.now() - 365 * DAY);
}

interface LocalPost { name: string; state?: string; searchUrl?: string }
const LINK = /https?:\/\/[^\s<>"]+/;
/** People cannot press a link in the text of a post there, but they can press a button. */
const body = (text: string, o: Options = {}) => {
  const summary = text.trim();
  const button = words(o, "button") || "LEARN_MORE";
  // An offer has a button of its own.
  if (o.as === "OFFER" || button === "none") return { summary };
  if (button === "CALL") return { summary, callToAction: { actionType: button } };
  const url = words(o, "link") || LINK.exec(text)?.[0].replace(/[.,;:!?)\]]+$/, "");
  return { summary, ...(url && { callToAction: { actionType: button, url } }) };
};
/** Google wants days and times in pieces, on the clock of the business. */
function occasion(o: Options) {
  const as = words(o, "as");
  if (as !== "EVENT" && as !== "OFFER") return { topicType: "STANDARD" };
  const piece = (key: string) => {
    const [year = 0, month = 0, day = 0, hours = 0, minutes = 0] = words(o, key).split(/\D/).map(Number);
    return { date: { year, month, day }, time: { hours, minutes, seconds: 0, nanos: 0 } };
  };
  const from = piece("from"), to = piece("to");
  const [couponCode, redeemOnlineUrl, termsConditions] = [words(o, "coupon"), words(o, "redeem"), words(o, "terms")];
  return {
    topicType: as, event: { title: words(o, "title"), schedule: { startDate: from.date, startTime: from.time, endDate: to.date, endTime: to.time } },
    ...(as === "OFFER" && { offer: { ...(couponCode && { couponCode }), ...(redeemOnlineUrl && { redeemOnlineUrl }), ...(termsConditions && { termsConditions }) } }),
  };
}

async function publish(ctx: ConnectorCtx, post: Outgoing): Promise<Published> {
  const o = chosen(post);
  const [picture, more] = post.media;
  if (more) throw new PublishError("fatal", "A post on Google takes one picture.");
  const media = picture && [{ mediaFormat: "PHOTO", sourceUrl: await ctx.webAddress(picture) }];
  let made = (await ask(ctx, `${REVIEWS}/${ctx.creds.place}/localPosts`, { commit: true, json: { ...body(post.text, o), ...occasion(o), ...(media && { media }) } })).json<LocalPost>();
  // A short look at what Google makes of it.
  for (const wait of [3_000, 7_000]) {
    if (made.state !== "PROCESSING") break;
    await ctx.sleep(wait);
    made = await ask(ctx, `${REVIEWS}/${made.name}`).then((r) => r.json<LocalPost>(), () => made);
  }
  if (made.state === "REJECTED") throw new PublishError("fatal", "Google did not take this post, because something in it is against its rules for posts. It may be a phone number, an email address or the name of a social profile in the text, or the picture.");
  return { id: made.name, ...(made.searchUrl && { url: made.searchUrl }) };
}

export const googleBusiness: Connector = {
  network: "google-business",
  name: "Google Business Profile",
  description: "Brings your Google reviews into the Inbox, where you answer them, and publishes posts on your business profile in Google Search and Maps.",
  wizard: "signin",
  identity: ["place"],
  fields: [{ key: "id", label: "Client ID", type: "text", required: true }, { key: "secret", label: "Client secret", type: "secret", required: true }],
  guide: ["Ask Google for permission with its form, and wait for the answer.", "Sign in with the Google account that looks after your business profile."],
  limits: { text: 1_500, media: 1, mediaTypes: ["image/jpeg", "image/png"], mediaSize: 5_000_000 },
  viaPage: true,
  hosts: () => [...Object.keys(SERVICES), GOOGLE_KEYS_HOST],
  signIn: {
    local: true,
    page: googlePage(BUSINESS_SCOPE),
    keys: async (ctx, { code, back, verifier }) => (await googleKeys.first(ctx, code, back, verifier)).creds,
    async ask(ctx) {
      const { who, list } = await businesses(ctx);
      if (!list.length) throw new PublishError("fatal", "This Google account looks after no business profile. Sign in with the account that you use at business.google.com.");
      return { who, fields: [{ key: "place", label: "Which business?", type: "select", required: true, options: list, ...(list.length === 1 && { value: list[0]!.value }) }] };
    },
  },
  renew: googleKeys.renew,
  async verify(ctx) {
    const { title } = await place(ctx);
    let note: string | undefined;
    try {
      await ask(ctx, `${REVIEWS}/${ctx.creds.place}/reviews?pageSize=1`);
    } catch (e) {
      if (!(e instanceof GoogleProblem) || e.kind !== "fatal" || e.login || e.stuck) throw e;
      note = `Google does not show the reviews of this business to the app. Its profile has to be verified first.${quote("Google", e.said ?? "")}`;
    }
    return { label: title ?? "Google Business Profile", ...(note ? { note } : endsSoon(ctx)) };
  },
  publish,
  async edit(ctx, post, { text }): Promise<Changed> {
    return ask(ctx, `${REVIEWS}/${post.id}?updateMask=summary${post.options?.as === "OFFER" ? "" : ",callToAction"}`, { method: "PATCH", json: body(text, post.options) }).then(() => "done" as const, gone);
  },
  async remove(ctx, post): Promise<Changed> {
    return ask(ctx, `${REVIEWS}/${post.id}`, { method: "DELETE" }).then(() => "done" as const, gone);
  },
  inbox: {
    // Google counts bytes, at most 4,096. A letter has up to four.
    limits: { text: 1_000 },
    reviews: true,
    // Google lets programs keep reviews for 30 days without looking again.
    keep: 30 * DAY,
    backlog: 90 * DAY,
    async posts(ctx) {
      const { title, metadata } = await place(ctx);
      return [{ id: ctx.creds.place!, text: title ?? "Your business", url: metadata?.mapsUri, at: ctx.now() }];
    },
    comments: async (ctx) => ({ list: (await reviews(ctx)).flatMap(seen), all: true }),
    async answer(ctx, { top }, text) {
      try {
        const reply = (await ask(ctx, `${REVIEWS}/${top}/reply`, { method: "PUT", json: { comment: text } })).json<Reply>();
        const no = refused(reply);
        if (no) throw new PublishError("fatal", no);
        return { id: `${top}/reply` };
      } catch (e) {
        return gone(e);
      }
    },
  },
};
