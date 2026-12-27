import type { Context, Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { z } from "zod";
import { LOOK_IDS, QUALITY_IDS, SHAPE_IDS } from "../shared/pictures.ts";
import type { PictureEvent } from "../shared/types.ts";
import { UserError } from "./context.ts";
import { LlmError } from "./llm/errors.ts";
import type { Studio } from "./studio.ts";

const id = z.number().int().positive();
const quality = z.enum(QUALITY_IDS);
const shapes = z.array(z.enum(SHAPE_IDS)).min(1, "Choose at least one shape.").max(SHAPE_IDS.length);
const order = z.object({
  idea: z.string().trim().min(3, "Say what the picture should show.").max(4000), words: z.string().max(200).default(""), shows: z.string().max(1500).default(""), look: z.enum(LOOK_IDS).default("auto"), brand: z.boolean().default(true),
  shapes, quality: quality.optional(), sources: z.array(id).max(4, "At most four photos.").default([]), change: id.nullish(),
});

export function pictureRoutes(app: Hono<any>, { studio, read }: { studio: Studio; read: <T extends z.ZodType>(c: Context, schema: T) => Promise<z.infer<T>> }): void {
  const number = (c: Context) => {
    const parsed = z.coerce.number().int().positive().safeParse(c.req.param("id"));
    if (!parsed.success) throw new UserError("Not found.", 404);
    return parsed.data;
  };
  /** The work goes on when the browser goes away: the picture is paid for, so it must be kept. */
  const follow = (c: Context, work: (emit: (e: PictureEvent) => void) => Promise<unknown>) =>
    streamSSE(c, async (stream) => {
      let queue = Promise.resolve();
      const emit = (e: PictureEvent) => void (queue = queue.then(() => (stream.aborted ? undefined : stream.writeSSE({ data: JSON.stringify(e) }))).catch(() => undefined));
      try {
        await work(emit);
      } catch (e) {
        const known = e instanceof UserError || e instanceof LlmError;
        if (!known) console.error("Picture:", e);
        // A plain rejection says nothing by itself, so the reason of the provider is added.
        emit({ type: "error", text: known ? `${e.message}${e instanceof LlmError && e.kind === "request" && e.detail ? ` It said: ${e.detail}` : ""}` : "Something went wrong inside the app." });
      }
      emit({ type: "end" });
      await queue;
    });

  app.get("/api/pictures", (c) => c.json({ pictures: studio.list(), photos: studio.photos(), making: studio.making }));
  app.get("/api/pictures/setup", (c) => c.json({ setup: studio.setup(), connections: studio.connections().map((x) => ({ id: x.id, label: x.label, provider: x.provider })) }));
  app.put("/api/pictures/setup", async (c) => c.json(studio.choose(await read(c, z.object({ connectionId: id, model: z.string().max(200), quality })))));
  app.post("/api/pictures/models", async (c) => c.json(await studio.models((await read(c, z.object({ connectionId: id }))).connectionId)));
  app.post("/api/pictures/test", async (c) => c.json(await studio.test()));
  app.post("/api/pictures/idea", async (c) => c.json(await studio.idea(await read(c, z.object({ title: z.string().max(300), text: z.string().trim().min(3, "Write the text of the post first.").max(100_000) })), c.req.raw.signal)));
  app.post("/api/pictures", async (c) => {
    const input = await read(c, order);
    return follow(c, (emit) => studio.make(input, "user", emit));
  });
  app.post("/api/pictures/:id/shapes", async (c) => {
    const of = number(c);
    const input = await read(c, z.object({ shapes, quality: quality.optional() }));
    return follow(c, (emit) => studio.extend(of, input.shapes, "user", input.quality, emit));
  });
  app.delete("/api/pictures/:id", async (c) => {
    await studio.remove(number(c));
    return c.json({ ok: true });
  });
}
