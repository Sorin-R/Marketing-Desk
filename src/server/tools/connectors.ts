import { randomBytes } from "node:crypto";
import type { ToolManifest } from "../../shared/tools.ts";
import { siteUrl } from "../connectors/http.ts";
import { type Changed, type Connector, type ConnectorCtx, type MediaFile, type OnlinePost, PublishError } from "../connectors/types.ts";
import { type Ctx, getSettings } from "../context.ts";
import type { ConnectorField } from "../../shared/types.ts";
import { ToolData } from "./data.ts";
import { allowedHosts, Host, sendWeb, visibleSettings, type WebRequest } from "./host.ts";
import { explainFailure } from "./checks.ts";
import type { Job } from "./sandbox/protocol.ts";
import { runJobs, ToolError } from "./sandbox/run.ts";

/** A connector may do one thing: talk to its network. */
class ConnectorHost extends Host {
  #ctx: ConnectorCtx;
  #media: MediaFile[];
  #mayChange: boolean;
  error: PublishError | null = null;
  changed = false;

  constructor(m: ToolManifest, data: ToolData, ctx: ConnectorCtx, media: MediaFile[], mayChange: boolean) {
    super(m, data);
    this.#ctx = ctx;
    this.#media = media;
    this.#mayChange = mayChange;
    this.settings = ctx.creds;
  }
  protected optedOut(): never { return this.refuse("A connector cannot use email."); }
  protected optedOutList(): never { return this.refuse("A connector cannot use email."); }
  protected mail(): never { return this.refuse("A connector cannot use email."); }
  protected queue(): never { return this.refuse("A connector cannot use email."); }
  protected test(): never { return this.refuse("A connector cannot use email."); }
  protected cancel(): never { return this.refuse("A connector cannot use email."); }
  protected posts(): never { return this.refuse("A connector cannot read posts."); }
  protected draft(): never { return this.refuse("A connector cannot make posts."); }
  protected channels(): never { return this.refuse("A connector cannot read channels."); }
  protected business(): never { return this.refuse("A connector cannot read the business profile."); }
  protected ai(): never { return this.refuse("A connector cannot use the AI."); }
  protected override changing() {
    // Checking a login must not post anything. Some networks only answer POST there, so it is allowed but never marked as "posted".
    if (this.#mayChange) this.changed = true;
  }
  protected async web(r: WebRequest) {
    try {
      return await sendWeb(this.#ctx.http, this.manifest, this.settings, r, this.#media);
    } catch (e) {
      if (!(e instanceof PublishError)) throw e;
      this.error = e;
      throw new ToolError(e.message);
    }
  }
}

/** Wraps a connector made in the chat, so that the publisher treats it like the built-in ones. */
export function toolConnector(ctx: Ctx, m: ToolManifest, code: string): Connector {
  const c = m.connector!;
  const work = async (job: Job, cx: ConnectorCtx, media: MediaFile[]): Promise<unknown> => {
    for (const h of m.permissions.web ?? []) if (h.startsWith("{")) siteUrl(cx.creds[h.slice(1, -1)] ?? "");
    const host = new ConnectorHost(m, ToolData.copy(null, m.id, "live", ""), cx, media, job.kind !== "verify");
    const [r] = await runJobs([{ job, context: { now: cx.now(), timezone: getSettings(ctx).timezone, language: "en-GB", frozen: false, seed: cx.idempotencyKey || randomBytes(16).toString("hex") }, answer: (method, a) => host.answer(method, a) }], { code, timeout: 120_000 }).finally(() => host.data.close());
    if (r!.ok) return r!.value;
    if (host.error && r!.kind === "app" && r!.message === host.error.message) throw host.error;
    // Something was already sent to the network, and then the tool failed. Nobody knows whether the post is online.
    throw new PublishError(host.changed ? "unknown" : "fatal", explainFailure(r!));
  };
  const later = async (kind: "edit" | "remove", cx: ConnectorCtx, post: OnlinePost, more: object): Promise<Changed> => {
    const v = (await work({ kind, settings: visibleSettings(m, cx.creds), post: { id: post.id, ...more } }, cx, [])) as { gone?: unknown } | null;
    return v?.gone === true ? "gone" : "done";
  };
  const can = (what: "edit" | "remove") => !!c.changes?.includes(what);
  return {
    network: c.network, name: c.name, description: m.description, fields: m.settings as ConnectorField[], guide: c.guide, limits: c.limits,
    hosts: (creds) => allowedHosts(m, creds),
    async verify(cx) {
      const v = (await work({ kind: "verify", settings: visibleSettings(m, cx.creds) }, cx, [])) as { label?: unknown } | null;
      return { label: String(v?.label ?? c.name).slice(0, 120) };
    },
    async publish(cx, post) {
      const media = post.media.map(({ name, mime, size, alt }) => ({ name, mime, size, alt }));
      const v = (await work({ kind: "publish", settings: visibleSettings(m, cx.creds), post: { title: post.title, text: post.text, media, key: cx.idempotencyKey } }, cx, post.media)) as { id?: unknown; url?: unknown } | null;
      const url = typeof v?.url === "string" && /^https?:\/\//.test(v.url) ? v.url.slice(0, 1000) : undefined;
      return { id: v?.id === undefined || v.id === null ? undefined : String(v.id).slice(0, 200), url };
    },
    ...(can("edit") && { edit: (cx: ConnectorCtx, post: OnlinePost, next: { title: string; text: string }) => later("edit", cx, post, next) }),
    ...(can("remove") && { remove: (cx: ConnectorCtx, post: OnlinePost) => later("remove", cx, post, {}) }),
  };
}
