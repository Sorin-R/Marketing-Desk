import type { Context, Hono } from "hono";
import { z } from "zod";
import { LENGTHS, SHOT_SHAPES } from "../shared/shots.ts";
import { UserError } from "./context.ts";
import type { Shots } from "./shots.ts";

const id = z.number().int().positive();
const form = { shape: z.enum(SHOT_SHAPES), seconds: z.number().int().refine((n) => LENGTHS.includes(n), "Choose a length from the list."), size: z.string().max(20), photo: id.nullable() };
const part = z.string().trim().min(4, "Enter both parts of the key: the key ID and the secret.").max(300).regex(/^[^\s:]+$/, "Copy the key ID and the secret without spaces.");

export function shotRoutes(app: Hono<any>, { shots, read }: { shots: Shots; read: <T extends z.ZodType>(c: Context, schema: T) => Promise<z.infer<T>> }): void {
  app.get("/api/shots", async (c) => c.json(await shots.view()));
  app.get("/api/shots/list", (c) => c.json(shots.list()));
  app.post("/api/shots/price", async (c) => c.json({ price: await shots.price(await read(c, z.object(form))) }));
  app.post("/api/shots", async (c) => {
    const { price, ...order } = await read(c, z.object({ ...form, idea: z.string().trim().min(3, "Say what happens in the video.").max(4000), price: z.number().min(0).max(1000) }));
    return c.json(await shots.make(order, price));
  });
  app.put("/api/shots/setup", async (c) => {
    await shots.choose(await read(c, z.object({ connectionId: id, model: z.string().max(200).optional() })));
    return c.json(await shots.view());
  });
  app.put("/api/shots/limit", async (c) => {
    shots.setLimit((await read(c, z.object({ limit: z.number().min(0).max(100_000).nullable() }))).limit);
    return c.json({ ok: true });
  });
  app.post("/api/shots/test", async (c) => c.json(await shots.test()));
  app.post("/api/shots/higgsfield", async (c) => {
    await shots.connect(await read(c, z.object({ id: part, secret: part })));
    return c.json(await shots.view());
  });
  app.delete("/api/shots/:id", async (c) => {
    const parsed = z.coerce.number().int().positive().safeParse(c.req.param("id"));
    if (!parsed.success) throw new UserError("Not found.", 404);
    await shots.remove(parsed.data);
    return c.json({ ok: true });
  });
  app.get("/api/tunes", (c) => c.json(shots.tunes()));
  app.put("/api/tunes/setup", async (c) => c.json(shots.chooseTunes(await read(c, z.object({ connectionId: id, model: z.string().max(200) })))));
  app.post("/api/tunes", async (c) => c.json(await shots.compose(await read(c, z.object({ mood: z.string().trim().min(3, "Say how the music should sound.").max(1000), seconds: z.number().int().min(30).max(300) })))));
  app.put("/api/voice", async (c) => {
    shots.chooseVoice((await read(c, z.object({ voice: z.string().max(100) }))).voice);
    return c.json({ ok: true });
  });
}
