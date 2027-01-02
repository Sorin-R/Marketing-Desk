import fs from "node:fs";
import path from "node:path";
import { getConnInfo } from "@hono/node-server/conninfo";
import { serveStatic } from "@hono/node-server/serve-static";
import { type Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { secureHeaders } from "hono/secure-headers";
import { streamSSE } from "hono/streaming";
import { z } from "zod";
import { APP_NAME, APP_VERSION, DEFAULT_PORT } from "../shared/app.ts";
import { type Kind, KINDS, type Sort, SORTS, STATES } from "../shared/find.ts";
import { WATCH_DAYS } from "../shared/results.ts";
import { choicesAt, connectAccount, listAccounts, recheckAccount, removeAccount, setUsual } from "./accounts.ts";
import type { Auth, User } from "./auth.ts";
import { brainSchema, getBrain, learnFromWebsite, saveBrain } from "./brain.ts";
import { keep as keepAttached } from "./attachments.ts";
import { attachRoutes } from "./chat-routes.ts";
import { connectorInfo } from "./connectors/index.ts";
import { competitorRoutes } from "./competitors.ts";
import { audit, getSettings, type Hub, saveSettings, UserError } from "./context.ts";
import { all, type Db } from "./db.ts";
import type { Desk, Running } from "./desk.ts";
import { LlmError } from "./llm/errors.ts";
import { accounts, signOut } from "./llm/chatgpt-account.ts";
import { publicProviders } from "./llm/providers.ts";
import { AiSignIns, aiReturnRoutes, aiSignInRoutes } from "./llm/signin.ts";
import { testConnection } from "./llm/test.ts";
import { delivery, Devices, handBack, receive } from "./link.ts";
import { deviceRoutes, moveRoutes, type Moves, PART } from "./move.ts";
import { readPlace, resting } from "./place.ts";
import { watch } from "./watch.ts";
import type { Wifi } from "./wifi.ts";
import { addOptOut } from "./optouts.ts";
import { stopFromBefore } from "./parcel.ts";
import { MOST_ATTACHED } from "../shared/attach.ts";
import { getSkill } from "./skills.ts";
import { MAX_UPLOAD } from "../shared/film.ts";
import { addCover, addFilmShape, addFitted, addMedia, addPaper, describeMedia, forPosts, getMedia, measureOld, mediaByIds, mediaPath, removeUpload } from "./media.ts";
import { SHAPE_IDS } from "../shared/pictures.ts";
import type { Connection } from "../shared/types.ts";
import { metaRoutes } from "./meta.ts";
import { allNetworks } from "./networks.ts";
import { findPosts } from "./find.ts";
import { approvePost, createPost, decideTarget, deletePost, getPost, listPosts, updatePost, withdrawPost } from "./posts.ts";
import { customersReport, metricsReport, type Report } from "./report.ts";
import { enterNumbers, metricsView } from "./results.ts";
import { csv, workbook } from "./sheets.ts";
import { contactRoutes } from "./contacts.ts";
import { salesRoutes } from "./sales.ts";
import { followUpRoutes } from "./followups.ts";
import { inboxRoutes } from "./inbox.ts";
import { digestRoutes } from "./digest.ts";
import { regularRoutes } from "./regulars.ts";
import { ownNewsRoutes } from "./own-news.ts";
import { trendRoutes } from "./trends.ts";
import { joinHeaders, joinRoutes, signUpRoutes } from "./signup.ts";
import { onlineRoutes } from "./online.ts";
import { phoneRoutes } from "./phone.ts";
import { learnRoutes } from "./learn.ts";
import { openings } from "./openings.ts";
import { slideRoutes } from "./slides.ts";
import { slotRoutes } from "./slots.ts";
import { filmRoutes } from "./films.ts";
import { spokenRoutes } from "./spoken.ts";
import { planRoutes } from "./plan.ts";
import { returnRoute, signInRoutes } from "./signin.ts";
import { pictureRoutes } from "./studio-routes.ts";
import { editorSources } from "./editor.ts";
import { editorRoutes } from "./editor-routes.ts";
import { sendFile } from "./send-file.ts";
import { shotRoutes } from "./shot-routes.ts";
import { videoRoutes } from "./video-routes.ts";
import { aiAppRoutes, mcpRoute, opens } from "./ai-apps.ts";
import { unsubscribe } from "./tools/mailer.ts";
import { linkRoutes, toolRoutes, unsubscribeRoutes } from "./tools/routes.ts";
import { updateRoutes, type Updates } from "./updates.ts";
import { fillIn, writePost } from "./write.ts";

export interface Services {
  hub: Hub;
  auth: Auth;
  desk: Desk;
  moves: Moves;
  wifi: Wifi;
  updates: Updates;
  webDir: string;
}

type Env = { Variables: { user: User } };

const OF_BUSINESS = /^\/api\/b\/[^/]+\//;

const id = z.coerce.number().int().positive();
const name = z.string().trim().min(1, "Enter a name.").max(60);
const password = z.string().min(10, "Use a password of at least 10 characters.").max(200);
const localTime = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/).nullable();
/** What fits a network is looked at in shared/options.ts. */
const options = z.record(z.string().max(40), z.union([z.string().max(400_000), z.number(), z.boolean(), z.array(z.string().max(500)).max(100)]));
const targets = z.array(z.object({ network: z.string().max(60), accountId: z.number().int().nullish(), text: z.string().max(100_000).nullish(), title: z.string().max(300).nullable().optional(), options: options.nullable().optional(), mediaIds: z.array(z.number().int()).max(20).nullable().optional() })).max(200);
const post = z.object({
  title: z.string().max(300), campaign: z.string().max(200), text: z.string().max(100_000), mediaIds: z.array(z.number().int()).max(20),
  targets, scheduledLocal: localTime, submit: z.boolean().default(false),
});
const mediaIds = z.array(z.number().int()).max(20).default([]);
const price = z.number().min(0).max(100_000).nullish();
const connection = z.object({
  provider: z.string().max(40), label: z.string().max(80).optional(), baseUrl: z.string().max(500).optional(), apiKey: z.string().max(1000).optional(),
  model: z.string().max(200), effort: z.enum(["auto", "low", "medium", "high", "maximum"]), monthlyLimit: price, priceIn: price, priceOut: price, backupId: z.number().int().nullish(),
  accountId: z.number().int().optional(), signIn: z.string().max(60).optional(),
});
const roleId = z.number().int().nullish();

const read = async <T extends z.ZodType>(c: Context, schema: T): Promise<z.infer<T>> => {
  const parsed = schema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) throw new UserError(parsed.error.issues[0]?.message ?? "The request was not valid.");
  return parsed.data;
};
const param = (c: Context) => {
  const parsed = id.safeParse(c.req.param("id"));
  if (!parsed.success) throw new UserError("Not found.", 404);
  return parsed.data;
};

const onError = (e: Error, c: Context) => {
  if (e instanceof UserError) return c.json({ error: e.message }, e.status);
  if (e instanceof LlmError) return c.json({ error: e.message, detail: e.detail }, 502);
  console.error(e);
  return c.json({ error: "Something went wrong inside the app. The details are in its log." }, 500);
};

export function createApp(s: Services): Hono<Env> {
  const { hub, auth, desk, moves, wifi, updates } = s;
  const app = new Hono<Env>();
  const devices = new Devices(hub);

  const source = (c: Context) => {
    const forwarded = hub.env.trustProxy ? c.req.header("x-forwarded-for")?.split(",").at(-1)?.trim() : undefined;
    try {
      return forwarded ?? getConnInfo(c).remote.address ?? "unknown";
    } catch {
      return "unknown";
    }
  };
  // Browsers share cookies between all ports of one address. A second copy on this computer must not end the login of the first.
  const COOKIE = hub.env.port === DEFAULT_PORT ? "md_session" : `md_session_${hub.env.port}`;
  const isHttps = (c: Context) => new URL(c.req.url).protocol === "https:" || (hub.env.trustProxy && c.req.header("x-forwarded-proto") === "https");

  app.onError(onError);

  const outside = editorSources(hub.editors);
  app.use("/join/*", joinHeaders);
  app.use(
    secureHeaders({
      contentSecurityPolicy: { defaultSrc: ["'self'"], imgSrc: ["'self'", "data:", "blob:"], mediaSrc: ["'self'", "blob:"], styleSrc: ["'self'", "'unsafe-inline'"], scriptSrc: ["'self'", ...outside.scripts], frameSrc: outside.frames, objectSrc: ["'none'"], baseUri: ["'none'"], formAction: ["'self'"], frameAncestors: ["'none'"] },
      referrerPolicy: "no-referrer",
      // Set by the reverse proxy when there is one. Sending it over plain http could lock the user out.
      strictTransportSecurity: false,
    }),
  );

  // On a personal computer only this machine may use the app, and its own Wi-Fi if the owner wants that. The name is checked too, because a
  // website could otherwise point its own name at 127.0.0.1 and talk to the app from the browser.
  app.use(async (c, next) => {
    const host = (c.req.header("host") ?? "").replace(/:\d+$/, "").toLowerCase();
    if (hub.env.mode === "computer" && !["localhost", "127.0.0.1", "[::1]"].includes(host) && !wifi.knows(host)) return c.text("Open the app through http://localhost", 403);
    // Browsers name the page that sends a request. Other websites are turned away.
    if (c.req.method !== "GET" && c.req.method !== "HEAD") {
      const origin = c.req.header("origin");
      const own = origin !== undefined && URL.canParse(origin) && new URL(origin).host === c.req.header("host");
      const known = hub.env.publicUrl !== null && origin === hub.env.publicUrl;
      // The pages here ask the browser not to say where a request comes from. A form then says “null”, but the browser still tells that it is the same website.
      const quiet = origin === "null" && c.req.header("sec-fetch-site") === "same-origin";
      if ((origin !== undefined && !own && !known && !quiet) || c.req.header("sec-fetch-site") === "cross-site") throw new UserError("This request came from another website.", 403);
    }
    return next();
  });

  app.use("/api/*", async (c, next) => {
    await next();
    if (!c.res.headers.has("cache-control")) c.header("cache-control", "no-store");
  });
  /** The address without the business, for example /api/posts. */
  const local = (c: Context) => c.req.path.replace(OF_BUSINESS, "/api/");
  const small = bodyLimit({ maxSize: 2_000_000, onError: () => { throw new UserError("The request is too large.", 413); } });
  const large = bodyLimit({ maxSize: MAX_UPLOAD + 100_000, onError: () => { throw new UserError("The file is larger than 50 MB.", 413); } });
  // Inside a request, a file of 1.8 MB becomes larger.
  const list = bodyLimit({ maxSize: 6_000_000, onError: () => { throw new UserError("This file is too large. Please split it into smaller ones.", 413); } });
  const piece = bodyLimit({ maxSize: PART + 1_000, onError: () => { throw new UserError("This part of the file is too large.", 413); } });
  // The list of all pictures can be long. A clip is counted while it goes to the disk.
  app.use("/api/*", (c, next) => (c.req.method === "POST" && /^\/api\/(videos\/clips|editor\/video)$/.test(local(c)) ? next() : local(c) === "/api/contacts/import" ? list(c, next) : c.req.method === "PUT" && local(c).startsWith("/api/device/move/") ? piece(c, next) : local(c) === "/api/device/move" ? large(c, next) : local(c) === "/api/media" || /^\/api\/(covers|series|papers|competitors\/finds|chats\/files|chats\/voice|skills\/read|media\/\d+\/fit|media\/\d+\/shape\/[a-z]+|videos\/\d+\/file|videos\/\d+\/voice\/[^/]+|videos\/music|videos\/clips\/\d+\/ready|films\/\d+\/heard|films\/\d+\/clips\/\d+\/file|editor\/photo)$/.test(local(c)) || local(c) === "/api/device/tools" ? large(c, next) : small(c, next)));

  const enter = (c: Context, user: User) => {
    const { token, maxAge } = auth.startSession(user);
    setCookie(c, COOKIE, token, { httpOnly: true, sameSite: "Strict", secure: isHttps(c), path: "/", maxAge });
    return c.json({ user: user.name });
  };

  app.get("/api/state", (c) => {
    const user = auth.readSession(getCookie(c, COOKIE));
    if (user) return c.json({ app: APP_NAME, version: APP_VERSION, mode: hub.env.mode, needsSetup: false, needsCode: false, user: user.name, secure: isHttps(c), place: hub.moving ? "moving" : readPlace(hub).at, businesses: desk.list() });
    return c.json({ app: APP_NAME, version: APP_VERSION, mode: hub.env.mode, needsSetup: auth.needsSetup(), needsCode: auth.setupCode !== null, user: null, secure: isHttps(c) });
  });
  app.get("/api/health", (c) => c.json({ ok: true }));
  app.post("/api/auth/setup", async (c) => {
    const input = await read(c, z.object({ name, password, code: z.string().max(40).optional(), timezone: z.string().max(80).optional() }));
    const user = await auth.setup(input, source(c));
    if (input.timezone) try { saveSettings(desk.first().ctx, { timezone: input.timezone }); } catch { /* the browser sent an unknown zone: UTC stays */ }
    return enter(c, user);
  });
  app.post("/api/auth/login", async (c) => enter(c, await auth.login(await read(c, z.object({ name: z.string().max(60), password: z.string().max(200) })), source(c))));

  // People who want the newsletter.
  joinRoutes(app, { all: () => desk.each().filter((r) => !r.ctx.closed).map((r) => r.signUps), resting: () => resting(hub), source, now: hub.now });
  // People who got a letter, and the owner's computer. Neither has a session here.
  unsubscribeRoutes(app, (token) => {
    if (desk.all().some((b) => unsubscribe(b, token))) return;
    const stop = stopFromBefore(hub, token);
    const b = stop && desk.get(stop.business);
    if (b) addOptOut(b.ctx, stop.address, "person");
  });
  mcpRoute(app, (key) => {
    for (const r of desk.each()) {
      const found = r.ctx.closed ? null : opens(r.ctx, key);
      if (found !== null) return { ctx: r.ctx, key: found, hold: (work) => r.hold(work) };
    }
    return null;
  }, () => (resting(hub) ? "The work is done at another place now. Ask there." : null));
  const aiSignIns = new AiSignIns(hub);
  aiReturnRoutes(app, aiSignIns);
  returnRoute(app, () => desk.each().map((r) => r.signIns));
  if (hub.env.mode === "server") {
    app.post("/api/pair", async (c) => c.json({ ...devices.pair(await read(c, z.object({ code: z.string().max(60), name: z.string().max(200) }))), version: APP_VERSION }));
    app.use("/api/device/*", async (c, next) => {
      devices.check(c.req.header("authorization"));
      await next();
    });
    app.delete("/api/device", (c) => {
      devices.remove(devices.check(c.req.header("authorization")).id);
      return c.json({ ok: true });
    });
    app.use("/api/device/tools/*", async (_, next) => {
      // A tool that arrived now would be deleted a moment later, together with everything else here.
      if (resting(hub)) throw new UserError("Your server is busy with a move. Try again in a few minutes.", 409);
      await next();
    });
    app.post("/api/device/tools", async (c) => {
      const d = await read(c, delivery);
      return c.json(await receive((await desk.forTools(d.business)).ctx, d));
    });
    app.post("/api/device/tools/:tool/return", async (c) => {
      const b = desk.get((await read(c, z.object({ business: z.string().max(20) }))).business);
      if (!b) throw new UserError("This tool is not on the server.", 404);
      return c.json(handBack(b.ctx, c.req.param("tool")));
    });
    deviceRoutes(app, moves, devices, hub, desk, read);
  }

  // Everything below needs a signed-in user.
  app.use("/api/*", async (c, next) => {
    const user = auth.readSession(getCookie(c, COOKIE));
    if (!user) throw new UserError("Please sign in.", 401);
    c.set("user", user);
    await next();
  });
  // While another copy does the work, this one shows only where it is. During a move, whatever was written here would be lost.
  app.use("/api/*", async (c, next) => {
    if (/^\/api\/(auth|move)(\/|$)/.test(c.req.path) || (c.req.path === "/api/link" && c.req.method !== "DELETE")) return next();
    if (resting(hub)) throw new UserError(hub.moving ? "Everything is being moved right now. Please wait a moment." : "The work is done at another place now. Please load this page again.", 409);
    return c.req.method === "GET" ? next() : moves.hold(next());
  });
  moveRoutes(app, moves, hub, read);
  linkRoutes(app, { hub, businesses: desk.all, devices, read });

  app.post("/api/auth/logout", (c) => {
    auth.endSession(getCookie(c, COOKIE));
    deleteCookie(c, COOKIE, { path: "/" });
    return c.json({ ok: true });
  });
  app.post("/api/auth/password", async (c) => {
    const input = await read(c, z.object({ current: z.string().max(200), next: password }));
    await auth.changePassword(c.get("user"), input.current, input.next);
    return enter(c, c.get("user"));
  });

  app.get("/api/wifi", (c) => c.json(wifi.look()));
  app.put("/api/wifi", async (c) => c.json(await wifi.set((await read(c, z.object({ on: z.boolean() }))).on)));

  updateRoutes(app, updates, read);

  // The businesses. Each has its own part of the app, which knows only its own database.
  app.get("/api/businesses", (c) => c.json(desk.list()));
  app.post("/api/businesses", async (c) => {
    const input = await read(c, z.object({ name: z.string().trim().min(1, "Enter the name of the business.").max(200), timezone: z.string().max(80).optional() }));
    const same = desk.list().some((b) => b.name.toLowerCase() === input.name.toLowerCase());
    if (same) throw new UserError("You already have a business with this name.", 409);
    return c.json({ id: desk.add(input).ctx.business });
  });
  app.get("/api/businesses/:id", (c) => c.json(desk.about(c.req.param("id"))));
  app.post("/api/businesses/:id/delete", async (c) => {
    await desk.remove(c.req.param("id"), auth, c.get("user"), (await read(c, z.object({ password: z.string().max(200) }))).password);
    return c.json(desk.list());
  });
  app.all("/api/b/:business/*", (c) => {
    const r = desk.get(c.req.param("business"));
    if (!r) throw new UserError("This business no longer exists.", 404);
    r.app ??= businessApp(r, moves, aiSignIns);
    return r.hold(Promise.resolve(r.app.fetch(c.req.raw, c.env)));
  });

  app.all("/api/*", () => {
    throw new UserError("Not found.", 404);
  });

  // The web interface
  const index = path.join(s.webDir, "index.html");
  app.use("/assets/*", async (c, next) => {
    await next();
    if (c.res.ok) c.header("cache-control", "public, max-age=31536000, immutable");
  });
  app.use("*", serveStatic({ root: path.relative(process.cwd(), s.webDir) || "." }));
  app.get("*", (c) => (fs.existsSync(index) ? c.html(fs.readFileSync(index, "utf8")) : c.text("The web interface is not built yet. Run: npm run build", 503)));
  return app;
}

/** Everything about one business. Its addresses begin with /api/b/ and the business. In here they look like /api/posts. */
function businessApp(r: Running, moves: Moves, aiSignIns: AiSignIns): Hono {
  const { ctx, llm, agent, publisher, results, signIns } = r;
  const app = new Hono({ getPath: (request) => new URL(request.url).pathname.replace(OF_BUSINESS, "/api/") });
  app.onError(onError);
  app.use(async (_, next) => {
    if (ctx.closed) throw new UserError("This business is being deleted or moved. Please load the page again.", 409);
    await next();
  });

  app.get("/api/settings", (c) => c.json({ ...getSettings(ctx), dataDir: ctx.hub.env.dataDir }));
  app.put("/api/settings", async (c) => {
    const change = await read(c, z.object({ timezone: z.string().max(80), paused: z.boolean(), lateMinutes: z.number().int().min(5).max(10_080), allowRestricted: z.boolean(), checkFacts: z.boolean() }).partial());
    const before = getSettings(ctx);
    const next = saveSettings(ctx, change);
    if (before.paused !== next.paused) audit(ctx, "user", next.paused ? "publishing.stopped" : "publishing.resumed");
    if (before.paused && !next.paused) void publisher.tick();
    return c.json(next);
  });
  app.get("/api/watch", (c) => c.json(watch(r)));
  app.get("/api/activity", (c) => {
    // What happened in this business, and what concerns the whole app, such as the login.
    // A new business does not begin with the past of the others.
    const last = (db: Db, since = 0) => all<{ at: number }>(db, "SELECT at, actor, action, detail FROM audit WHERE at >= ? ORDER BY id DESC LIMIT 100", since);
    return c.json([...last(ctx.db), ...last(ctx.hub.db, r.since)].sort((a, b) => b.at - a.at).slice(0, 100));
  });

  // AI models
  app.get("/api/llm/providers", (c) => c.json(publicProviders()));
  app.get("/api/llm/connections", (c) => c.json({ connections: llm.list(), roles: getSettings(ctx).roles, used: llm.used() }));
  // After a sign-in the key stays here. The browser only says which sign-in it means.
  const signedIn = <T extends { signIn?: string; apiKey?: string }>({ signIn, ...input }: T) => (signIn ? { ...input, apiKey: aiSignIns.key(signIn) } : input);
  const keep = async (c: Context, save: (input: Omit<z.infer<typeof connection>, "signIn">) => Connection) => {
    const input = await read(c, connection);
    const done = save(signedIn(input));
    if (input.signIn) aiSignIns.forget(input.signIn);
    return c.json(done);
  };
  app.post("/api/llm/connections", (c) => keep(c, (input) => llm.create(input)));
  app.put("/api/llm/connections/:id", (c) => keep(c, (input) => llm.update(param(c), input)));
  app.delete("/api/llm/connections/:id", async (c) => {
    const account = llm.remove(param(c));
    // Nothing uses this subscription any more, so its sign-in ends too.
    return c.json({ ended: account === null || (await signOut(ctx.hub, account)) });
  });
  app.get("/api/llm/accounts", (c) => c.json(accounts(ctx.hub)));
  app.delete("/api/llm/accounts/:id", async (c) => {
    const account = param(c);
    if (llm.list().some((x) => x.account?.id === account)) throw new UserError("One of your models uses this sign-in. Remove the model first.", 409);
    return c.json({ ended: await signOut(ctx.hub, account) });
  });
  aiSignInRoutes(app, aiSignIns, read);
  app.post("/api/llm/models", async (c) =>
    c.json(await llm.models(signedIn(await read(c, z.object({ provider: z.string().max(40), baseUrl: z.string().max(500).optional(), apiKey: z.string().max(1000).optional(), connectionId: z.number().int().optional(), accountId: z.number().int().optional(), signIn: z.string().max(60).optional() }))))),
  );
  app.put("/api/llm/roles", async (c) => {
    const input = await read(c, z.object({ default: z.number().int(), chat: roleId, writing: roleId, checking: roleId, learning: roleId }));
    const roles = Object.fromEntries(Object.entries(input).filter((e): e is [string, number] => typeof e[1] === "number"));
    for (const v of Object.values(roles)) llm.get(v);
    return c.json(saveSettings(ctx, { roles }).roles);
  });
  app.post("/api/llm/connections/:id/test", (c) => {
    const connectionId = param(c);
    llm.get(connectionId);
    return streamSSE(c, async (stream) => {
      let queue = Promise.resolve();
      const send = (data: unknown) => (queue = queue.then(() => stream.writeSSE({ data: JSON.stringify(data) })));
      try {
        const report = await moves.hold(testConnection(ctx, llm, connectionId, (check) => void send({ check })));
        void send({ report });
      } catch (e) {
        console.error("Test:", e);
        void send({ error: "The test stopped because of a problem inside the app." });
      }
      await queue;
    });
  });

  aiAppRoutes(app, ctx, () => {
    const { mode, port, publicUrl } = ctx.hub.env;
    return {
      address: `${mode === "server" ? (publicUrl ?? `http://localhost:${port}`) : `http://localhost:${port}`}/mcp`,
      program: mode === "server" ? null : { command: process.execPath, file: path.join(import.meta.dirname, "bridge.ts") },
    };
  }, read, param);

  // Business profile
  app.get("/api/brain", (c) => c.json(getBrain(ctx)));
  app.put("/api/brain", async (c) => c.json(saveBrain(ctx, await read(c, brainSchema))));
  app.post("/api/brain/learn", async (c) => {
    const { url } = await read(c, z.object({ url: z.string().min(3, "Enter your website address.").max(500) }));
    return c.json(await learnFromWebsite(ctx, llm, url, c.req.raw.signal));
  });

  // Networks and accounts
  app.get("/api/networks", (c) => c.json({ networks: allNetworks(ctx), connectors: connectorInfo(ctx) }));
  app.get("/api/accounts", (c) => c.json(listAccounts(ctx)));
  app.post("/api/accounts", async (c) => {
    const input = await read(c, z.object({ network: z.string().max(60), fields: z.record(z.string(), z.union([z.string().max(20_000), z.boolean()])) }));
    return c.json(await connectAccount(ctx, input.network, input.fields));
  });
  app.post("/api/accounts/:id/check", async (c) => c.json(await recheckAccount(ctx, param(c))));
  app.put("/api/accounts/:id/usual", async (c) => c.json(setUsual(ctx, param(c), await read(c, options))));
  app.get("/api/accounts/:id/choices/:what", async (c) => c.json(await choicesAt(ctx, param(c), c.req.param("what"))));
  app.delete("/api/accounts/:id", (c) => {
    removeAccount(ctx, param(c));
    return c.json({ ok: true });
  });

  metaRoutes(app, ctx, read);
  signInRoutes(app, signIns, read);

  // Media
  app.post("/api/media/:id/fit", async (c) => {
    const file = (await c.req.formData().catch(() => null))?.get("file");
    if (!(file instanceof File)) throw new UserError("Choose a file.");
    return c.json(await addFitted(ctx, param(c), new Uint8Array(await file.arrayBuffer())));
  });
  /** The same video in another shape. The browser made it. */
  app.post("/api/media/:id/shape/:shape", async (c) => {
    const to = SHAPE_IDS.find((s) => s === c.req.param("shape"));
    if (!to) throw new UserError("Choose one of the shapes.");
    return c.json(await addFilmShape(ctx, param(c), to, new Uint8Array(await c.req.arrayBuffer())));
  });
  app.post("/api/covers", async (c) => {
    const form = await c.req.formData().catch(() => null);
    const files = (form?.getAll("file") ?? []).filter((f) => f instanceof File);
    return c.json(await addCover(ctx, await Promise.all(files.map(async (f) => new Uint8Array(await f.arrayBuffer()))), form?.get("ai") === "true"));
  });
  app.post("/api/papers", async (c) => {
    const file = (await c.req.formData().catch(() => null))?.get("file");
    if (!(file instanceof File)) throw new UserError("Choose a file.");
    return c.json(await addPaper(ctx, file.name, new Uint8Array(await file.arrayBuffer())));
  });
  app.post("/api/media", async (c) => {
    const file = (await c.req.formData().catch(() => null))?.get("file");
    if (!(file instanceof File)) throw new UserError("Choose a file.");
    return c.json(await addMedia(ctx, file.name, new Uint8Array(await file.arrayBuffer())));
  });
  app.put("/api/media/:id", async (c) => {
    const { alt } = await read(c, z.object({ alt: z.string().max(1500) }));
    describeMedia(ctx, param(c), alt.trim());
    return c.json({ ok: true });
  });
  app.get("/api/media", async (c) => {
    await measureOld(ctx);
    return c.json(forPosts(ctx, 300));
  });
  app.delete("/api/media/:id", async (c) => {
    await removeUpload(ctx, param(c));
    return c.json({ ok: true });
  });
  app.get("/api/media/:id", (c) => {
    const m = getMedia(ctx, param(c));
    // A PDF can hold a program of its own, so it is only saved and never opened inside the app.
    c.header("content-disposition", `${c.req.query("download") !== undefined || m.mime === "application/pdf" ? "attachment" : "inline"}; filename*=UTF-8''${encodeURIComponent(m.name)}`);
    return sendFile(c, mediaPath(ctx, m), m.mime);
  });

  pictureRoutes(app, { studio: r.studio, read });
  shotRoutes(app, { shots: r.shots, read });
  videoRoutes(app, { videos: r.videos, read });
  editorRoutes(app, { editor: r.editor, read });

  // Posts
  app.get("/api/posts", (c) => {
    const q = z.object({ from: z.coerce.number().optional(), to: z.coerce.number().optional() }).safeParse(c.req.query());
    return c.json(listPosts(ctx, q.success ? q.data : {}));
  });
  app.get("/api/posts/find", (c) => {
    // A filter that makes no sense, for example from an old link, is left out instead of hiding everything.
    const day = z.string().regex(/^\d{4}-\d\d-\d\d$/).optional().catch(undefined);
    const text = z.string().max(200).optional().catch(undefined);
    const one = <T extends string>(list: readonly T[]) => z.enum(list as [T, ...T[]]).optional().catch(undefined);
    const filter = z.object({ q: text, channel: text, campaign: text, from: day, to: day, state: one(STATES), kind: one(Object.keys(KINDS) as Kind[]), sort: one(Object.keys(SORTS) as Sort[]), limit: z.coerce.number().int().min(1).max(1000).optional().catch(undefined) });
    return c.json(findPosts(ctx, filter.parse(c.req.query())));
  });
  app.get("/api/posts/:id", async (c) => {
    await measureOld(ctx);
    return c.json(getPost(ctx, param(c)));
  });
  app.post("/api/posts", async (c) => {
    const { submit, ...input } = await read(c, post);
    return c.json(createPost(ctx, input, "user", submit));
  });
  app.put("/api/posts/:id", async (c) => {
    const { submit, ...input } = await read(c, post);
    return c.json(updatePost(ctx, param(c), input, "user", submit));
  });
  app.delete("/api/posts/:id", (c) => {
    deletePost(ctx, param(c));
    return c.json({ ok: true });
  });
  app.post("/api/posts/:id/approve", async (c) => {
    // The screen sends the version it showed. If the post changed since, the person must look again.
    const { updatedAt } = await read(c, z.object({ updatedAt: z.number() }));
    const postId = param(c);
    if (getPost(ctx, postId).updatedAt !== updatedAt) throw new UserError("This post changed while you were looking at it. Please check it again.", 409);
    const approved = approvePost(ctx, postId);
    void publisher.tick();
    return c.json(approved);
  });
  /** Only looks. Whatever it finds, the post can be approved. */
  app.post("/api/posts/:id/check", async (c) => c.json(await r.checker.post(getPost(ctx, param(c)).id)));
  app.post("/api/posts/:id/withdraw", (c) => c.json(withdrawPost(ctx, param(c))));
  app.post("/api/targets/:id", async (c) => {
    const { action, url } = await read(c, z.object({ action: z.enum(["send", "posted", "skip"]), url: z.string().max(2000).optional() }));
    const result = decideTarget(ctx, param(c), action, url);
    if (action === "send") void publisher.tick();
    return c.json(result);
  });
  onlineRoutes(app, r.online, read, param);
  planRoutes(app, r.planner, read, param);
  competitorRoutes(app, r.competitors, read, param);
  learnRoutes(app, r.learn, read, param);
  slideRoutes(app, { ctx, llm, read, param });
  slotRoutes(app, ctx, read);
  spokenRoutes(app, r.spoken, read);
  filmRoutes(app, r.films, read);
  digestRoutes(app, r.digests, read, param);
  ownNewsRoutes(app, r.ownNews, read, param);
  trendRoutes(app, r.trends, read, param);
  regularRoutes(app, r.regulars, read);
  signUpRoutes(app, r.signUps, read);
  inboxRoutes(app, r.inbox, read, param);
  contactRoutes(app, ctx, read, param);
  salesRoutes(app, ctx, read);
  followUpRoutes(app, r.followups, read, param);
  phoneRoutes(app, r.phone, read);
  app.get("/api/results", (c) => c.json(metricsView(ctx, z.coerce.number().int().min(1).max(WATCH_DAYS).catch(30).parse(c.req.query("days")))));
  const file = (c: Context, { file, sheets, main }: Report) => {
    const table = c.req.query("as") === "csv";
    c.header("content-disposition", `attachment; filename="${file}.${table ? "csv" : "xlsx"}"`);
    c.header("cache-control", "no-store");
    return table ? c.body(csv(main), 200, { "content-type": "text/csv; charset=utf-8" }) : c.body(new Uint8Array(workbook(sheets)), 200, { "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  };
  app.get("/api/results/download", (c) => file(c, metricsReport(ctx, z.coerce.number().int().min(1).max(WATCH_DAYS).catch(30).parse(c.req.query("days")), c.req.query("channel") || null)));
  app.get("/api/sales/download", (c) => file(c, customersReport(ctx, z.coerce.number().int().min(1).max(366).catch(90).parse(c.req.query("days")))));
  app.post("/api/results/check", async (c) => {
    return c.json({ failed: await results.checkNow() });
  });
  app.put("/api/targets/:id/numbers", async (c) => {
    const count = z.number().int().min(0).max(1e10).optional();
    enterNumbers(ctx, param(c), await read(c, z.object({ views: count, likes: count, comments: count, shares: count, saves: count, clicks: count }).nullable()));
    return c.json({ ok: true });
  });

  app.post("/api/write", async (c) => {
    const input = await read(c, z.object({ brief: z.string().trim().min(3, "Say what the post is about.").max(5000), targets, current: z.object({ title: z.string().max(300), text: z.string().max(100_000) }).optional(), mediaIds }));
    const files = mediaByIds(ctx, input.mediaIds);
    return c.json(await writePost(ctx, llm, { ...input, hasMedia: files.length > 0, film: files.some((f) => f.mime.startsWith("video/")) }, c.req.raw.signal));
  });
  app.post("/api/write/openings", async (c) => c.json(await openings(ctx, llm, await read(c, z.object({ text: z.string().max(100_000), network: z.string().max(60).nullable() })), c.req.raw.signal)));
  app.post("/api/write/settings", async (c) => c.json(await fillIn(ctx, llm, await read(c, z.object({ title: z.string().max(300), text: z.string().max(100_000), targets, mediaIds })), c.req.raw.signal)));

  // Chat
  app.get("/api/chats", (c) => c.json(agent.list()));
  app.post("/api/chats", (c) => c.json(agent.create()));
  attachRoutes(app, { ctx, llm, agent, read, param });
  app.get("/api/chats/:id", (c) => c.json(agent.open(param(c))));
  app.put("/api/chats/:id", async (c) => c.json(agent.rename(param(c), (await read(c, z.object({ title: z.string().trim().min(1, "Type a name.").max(120) }))).title)));
  app.delete("/api/chats/:id", (c) => {
    agent.remove(param(c));
    return c.json({ ok: true });
  });
  app.post("/api/chats/:id/stop", (c) => {
    agent.stop(param(c));
    return c.json({ ok: true });
  });
  app.post("/api/chats/:id", async (c) => {
    const chatId = param(c);
    const { text, effort, attach, learn } = await read(c, z.object({
      text: z.string().trim().max(20_000, "This message is too long. Add the text as a file, with the button +."), effort: z.enum(["auto", "low", "medium", "high", "maximum"]).optional(),
      attach: z.array(z.discriminatedUnion("kind", [z.object({ kind: z.enum(["picture", "video"]), id, view: id.nullable() }), z.object({ kind: z.literal("file"), id })])).max(MOST_ATTACHED, `A message can have ${MOST_ATTACHED} things beside the words at most.`).default([]),
      learn: z.object({ skill: id.nullable() }).optional(),
    }).refine((m) => m.text || m.attach.length, "Type a message."));
    const chat = agent.open(chatId);
    if (chat.busy) throw new UserError("The assistant is still working on the last message.", 409);
    if (learn && !chat.messages.length) throw new UserError("This chat is empty. Work on something first, and then save what worked.");
    if (learn?.skill) getSkill(ctx, learn.skill);
    llm.connectionFor("chat");
    // Before the answer begins: after that, a refusal could no longer be shown as one.
    const attached = keepAttached(ctx, chatId, attach);
    return streamSSE(c, async (stream) => {
      let queue = Promise.resolve();
      // If the browser goes away the work continues, and the result is in the chat when it returns.
      await moves.hold(agent.send(chatId, text, (event) => {
        queue = queue.then(() => (stream.aborted ? undefined : stream.writeSSE({ data: JSON.stringify(event) }))).catch(() => undefined);
      }, null, effort, attached, learn));
      await queue;
    });
  });

  toolRoutes(app, { ctx, tools: r.tools, read });

  app.all("*", () => {
    throw new UserError("Not found.", 404);
  });
  return app;
}
