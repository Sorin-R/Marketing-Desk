import type { ReadableStream } from "node:stream/web";
import type { Context, Hono } from "hono";
import { z } from "zod";
import { MOST_SCENES } from "../shared/videos.ts";
import { UserError } from "./context.ts";
import { sendFile } from "./send-file.ts";
import { planSchema, type Videos } from "./videos.ts";

const id = z.number().int().positive();

export function videoRoutes(app: Hono<any>, { videos, read }: { videos: Videos; read: <T extends z.ZodType>(c: Context, schema: T) => Promise<z.infer<T>> }): void {
  const number = (c: Context, name = "id") => {
    const parsed = z.coerce.number().int().positive().safeParse(c.req.param(name));
    if (!parsed.success) throw new UserError("Not found.", 404);
    return parsed.data;
  };

  app.get("/api/videos", async (c) => c.json({ videos: videos.list(), clips: await videos.uploads() }));
  app.post("/api/videos", async (c) => c.json(videos.create(await read(c, z.object({ title: z.string().max(200).optional(), post: id.nullish(), pictures: z.array(id).max(MOST_SCENES).optional() })))));
  app.get("/api/videos/voices", (c) => c.json(videos.voices()));
  app.get("/api/videos/pictures", (c) => c.json(videos.pictures()));
  app.get("/api/videos/music", (c) => c.json(videos.music()));
  app.post("/api/videos/music", async (c) => c.json(await videos.addMusic((c.req.query("name") ?? "").slice(0, 300), Number(c.req.query("seconds")), new Uint8Array(await c.req.arrayBuffer()))));
  app.get("/api/videos/music/:id", (c) => {
    const file = videos.musicFile(number(c));
    return sendFile(c, file.path, file.mime);
  });
  app.delete("/api/videos/music/:id", async (c) => {
    await videos.removeMusic(number(c));
    return c.json({ ok: true });
  });
  // The file itself is the request, without a form around it, so that it can go straight to the disk.
  app.post("/api/videos/clips", async (c) => c.json(await videos.addClip((c.req.query("name") ?? "").slice(0, 300) || "video", c.req.raw.body as ReadableStream<Uint8Array> | null)));
  // Networks want an MP4 of a certain size. The browser makes it from the film of a phone, once for all posts.
  app.get("/api/videos/clips/:id/ready", (c) => c.json({ ready: videos.ready(number(c)) }));
  app.post("/api/videos/clips/:id/ready", async (c) => c.json(await videos.addReady(number(c), new Uint8Array(await c.req.arrayBuffer()))));
  app.post("/api/videos/suggest", async (c) =>
    c.json(await videos.suggest(await read(c, z.object({ idea: z.string().max(4000), post: id.nullable(), pictures: z.array(id).max(MOST_SCENES), scenes: z.number().int().min(1).max(MOST_SCENES - 1), voice: z.boolean() })), c.req.raw.signal)));
  app.get("/api/videos/:id", (c) => c.json(videos.get(number(c))));
  app.put("/api/videos/:id", async (c) => {
    const of = number(c);
    return c.json(videos.save(of, await read(c, z.object({ title: z.string().max(200), plan: planSchema }))));
  });
  app.delete("/api/videos/:id", async (c) => {
    await videos.remove(number(c));
    return c.json({ ok: true });
  });
  // The voice is paid for as soon as it is ordered, so the work goes on when the browser goes away.
  app.post("/api/videos/:id/voice", async (c) => {
    const of = number(c);
    return c.json(await videos.speak(of, (await read(c, z.object({ scenes: z.array(z.string().max(40)).max(MOST_SCENES).optional() }))).scenes));
  });
  // What the owner said for one scene. The browser has cut off the silence and made a small sound file of it.
  app.post("/api/videos/:id/voice/:scene", async (c) => c.json(await videos.keepVoice(number(c), c.req.param("scene"), new Uint8Array(await c.req.arrayBuffer()))));
  app.delete("/api/videos/:id/voice/:scene", async (c) => c.json(await videos.dropVoice(number(c), c.req.param("scene"))));
  app.get("/api/videos/:id/sounds/:sound", async (c) => c.body(new Uint8Array(await videos.sound(number(c), number(c, "sound"))), 200, { "content-type": "audio/wav", "cache-control": "private, max-age=86400" }));
  app.post("/api/videos/:id/post", (c) => c.json(videos.place(number(c))));
  app.post("/api/videos/:id/file", async (c) => {
    const form = await c.req.formData().catch(() => null);
    const file = form?.get("file");
    const updatedAt = Number(form?.get("updatedAt"));
    if (!(file instanceof File) || !Number.isInteger(updatedAt)) throw new UserError("The video did not arrive.");
    return c.json(await videos.finish(number(c), updatedAt, new Uint8Array(await file.arrayBuffer())));
  });
}
