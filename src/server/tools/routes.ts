import type { Context, Hono } from "hono";
import { z } from "zod";
import { SOURCE_URL } from "../../shared/app.ts";
import { type Ctx, type Hub, UserError } from "../context.ts";
import { bringBack, connectServer, type Devices, disconnectServer, sendTool, serverLink } from "../link.ts";
import { addOptOut, listOptOuts, removeOptOut } from "../optouts.ts";
import { EXAMPLES, readExample } from "./agent-tools.ts";
import { readPackage } from "./package.ts";
import type { Tools } from "./service.ts";

const values = z.record(z.string().max(60), z.unknown());
const plan = z.object({ on: z.boolean(), askFirst: z.boolean(), at: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Enter a time such as 09:00."), weekday: z.number().int().min(1).max(7), day: z.number().int().min(1).max(28) }).partial();

const number = (c: Context) => {
  const n = Number(c.req.param("id"));
  if (!Number.isSafeInteger(n) || n < 1) throw new UserError("Not found.", 404);
  return n;
};

/** Everything here needs a signed-in person. */
export function toolRoutes(app: Hono<any>, o: { ctx: Ctx; tools: Tools; read: <T extends z.ZodType>(c: Context, schema: T) => Promise<z.infer<T>> }): void {
  const { ctx, tools, read } = o;
  const id = (c: Context) => c.req.param("tool")!;
  const ok = { ok: true };

  app.get("/api/tools", (c) => c.json({ tools: tools.list(), waiting: tools.waiting(), examples: EXAMPLES.map((name) => { const { manifest: m } = readExample(name); return { id: m.id, name: m.name, description: m.description, added: tools.exists(m.id) }; }) }));
  app.post("/api/tools/examples/:name", async (c) => {
    const p = readExample(c.req.param("name"));
    await tools.saveDraft(p, "Ready-made tool that comes with the app.", "example", false);
    return c.json(tools.detail(p.manifest.id));
  });
  app.post("/api/tools/import", async (c) => {
    const { package: p } = await read(c, z.object({ package: z.object({ manifest: z.unknown(), code: z.string().optional(), tests: z.string().optional() }) }));
    const clean = readPackage(p);
    await tools.saveDraft(clean, "Added from a file.", "file", tools.exists(clean.manifest.id));
    return c.json(tools.detail(clean.manifest.id));
  });

  app.get("/api/tools/requests/:id", (c) => c.json(tools.request(number(c))));
  app.post("/api/tools/requests/:id", async (c) => c.json(await tools.decide(number(c), (await read(c, z.object({ yes: z.boolean() }))).yes)));

  app.get("/api/tools/:tool", (c) => c.json(tools.detail(id(c))));
  app.delete("/api/tools/:tool", (c) => {
    tools.remove(id(c));
    return c.json(ok);
  });
  app.get("/api/tools/:tool/package", (c) => {
    const { manifest, code, tests } = tools.source(id(c), c.req.query("draft") !== undefined);
    if (c.req.query("download") !== undefined) c.header("content-disposition", `attachment; filename="${manifest.id}.tool.json"`);
    return c.json({ manifest, code, tests, ...(SOURCE_URL && { madeWith: SOURCE_URL }) });
  });
  app.get("/api/tools/:tool/runs", (c) => c.json(tools.runs(id(c))));
  app.post("/api/tools/:tool/view", async (c) => {
    const i = await read(c, z.object({ page: z.string().max(60), params: values.default({}), trial: z.boolean().default(false) }));
    return c.json({ blocks: await tools.view(id(c), i.page, i.params, i.trial) });
  });
  app.post("/api/tools/:tool/run", async (c) => {
    const i = await read(c, z.object({ action: z.string().max(60), input: values.default({}), trial: z.boolean().default(false) }));
    return c.json(await tools.run(id(c), i.action, i.input, "user", i.trial));
  });
  app.post("/api/tools/:tool/check", async (c) => c.json(await tools.recheck(id(c))));
  app.post("/api/tools/:tool/keep", async (c) => {
    const i = await read(c, z.object({ version: z.number().int(), access: z.array(z.string().max(500)).max(50) }));
    tools.keep(id(c), i.version, i.access);
    return c.json(tools.detail(id(c)));
  });
  app.delete("/api/tools/:tool/draft", (c) => {
    tools.dropDraft(id(c));
    return c.json(ok);
  });
  app.post("/api/tools/:tool/version", async (c) => {
    tools.rollback(id(c), (await read(c, z.object({ version: z.number().int() }))).version);
    return c.json(tools.detail(id(c)));
  });
  app.post("/api/tools/:tool/status", async (c) => {
    const { on } = await read(c, z.object({ on: z.boolean() }));
    if (tools.detail(id(c)).status === "moved") throw new UserError("This tool works on your server. Bring it back first.", 409);
    tools.setStatus(id(c), on ? "on" : "off");
    return c.json(tools.detail(id(c)));
  });
  app.put("/api/tools/:tool/settings", async (c) => {
    tools.saveSettings(id(c), await read(c, z.record(z.string().max(60), z.union([z.string().max(20_000), z.boolean(), z.null()]))));
    return c.json(tools.detail(id(c)));
  });
  app.put("/api/tools/:tool/options", async (c) => {
    tools.saveOptions(id(c), await read(c, z.object({ emailAccountId: z.number().int().nullable(), dailyEmails: z.number().int().min(1, "Allow at least one email a day.").max(50_000), schedules: z.record(z.string().max(60), plan), trialWeb: z.boolean() }).partial()));
    return c.json(tools.detail(id(c)));
  });

  // People who asked for no more email
  app.get("/api/optouts", (c) => c.json(listOptOuts(ctx)));
  app.post("/api/optouts", async (c) => {
    addOptOut(ctx, (await read(c, z.object({ address: z.string().max(300) }))).address, "owner");
    return c.json(listOptOuts(ctx));
  });
  app.post("/api/optouts/remove", async (c) => {
    removeOptOut(ctx, (await read(c, z.object({ address: z.string().max(300) }))).address);
    return c.json(listOptOuts(ctx));
  });

  // Computer and server
  app.post("/api/tools/:tool/send", async (c) => c.json(await sendTool(ctx, id(c), await read(c, z.object({ withData: z.boolean(), force: z.boolean().default(false) })))));
  app.post("/api/tools/:tool/return", async (c) => {
    await bringBack(ctx, id(c));
    return c.json(tools.detail(id(c)));
  });
}

/** The connection between the computer and the server belongs to the app, not to a business. */
export function linkRoutes(app: Hono<any>, o: { hub: Hub; businesses: () => Ctx[]; devices: Devices; read: <T extends z.ZodType>(c: Context, schema: T) => Promise<z.infer<T>> }): void {
  const { hub, devices, read } = o;
  const ok = { ok: true };
  app.get("/api/link", (c) => c.json({ server: serverLink(hub), devices: hub.env.mode === "server" ? devices.list() : [] }));
  app.post("/api/link", async (c) => {
    if (hub.env.mode === "server") throw new UserError("This is the server. Enter its address in the app on your computer.");
    const i = await read(c, z.object({ url: z.string().trim().min(3, "Enter the address of your server.").max(500), code: z.string().trim().min(6, "Enter the code that your server shows.").max(40) }));
    return c.json(await connectServer(hub, i.url, i.code));
  });
  app.delete("/api/link", async (c) => {
    await disconnectServer(hub, o.businesses());
    return c.json(ok);
  });
  app.post("/api/devices/code", (c) => {
    if (hub.env.mode !== "server") throw new UserError("Only a server can show this code.");
    return c.json(devices.newCode());
  });
  app.delete("/api/devices/:id", (c) => {
    devices.remove(number(c));
    return c.json(ok);
  });
}

/** A page for people who are not signed in here. */
export const page = (title: string, body: string) =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="robots" content="noindex"><title>${title}</title></head><body style="font:18px/1.5 system-ui,sans-serif;max-width:32rem;margin:15vh auto;padding:0 1rem"><h1 style="font-size:1.6rem">${title}</h1>${body}</body></html>`;

/** Opened from a letter by people without an account. Opening it changes nothing, because mail programs open links by themselves. */
export function unsubscribeRoutes(app: Hono<any>, onYes: (token: string) => void): void {
  app.get("/unsubscribe/:token", (c) => c.html(page("Stop these emails?", `<p>Press the button and you get no more emails from this sender.</p><form method="post"><button style="font:inherit;padding:.6rem 1.2rem">Yes, stop the emails</button></form>`)));
  app.post("/unsubscribe/:token", (c) => {
    onYes(c.req.param("token"));
    return c.html(page("Done", "<p>You get no more emails from this sender.</p>"));
  });
}
