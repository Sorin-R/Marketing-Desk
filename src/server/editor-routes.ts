import type { ReadableStream } from "node:stream/web";
import type { Context, Hono } from "hono";
import { z } from "zod";
import { EDITOR_IDS } from "../shared/editor.ts";
import type { Editor } from "./editor.ts";

const key = z.string().trim().min(8, "Paste the whole key.").max(500).regex(/^[\x21-\x7e]+$/, "The key must not have spaces or line breaks in it.");
const which = z.enum(EDITOR_IDS, "This version of the app does not know this editor.");
const project = z.string().min(1).max(200);

export function editorRoutes(app: Hono<any>, { editor, read }: { editor: Editor; read: <T extends z.ZodType>(c: Context, schema: T) => Promise<z.infer<T>> }): void {
  const name = (c: Context, otherwise: string) => (c.req.query("name") ?? "").slice(0, 300) || otherwise;
  /** The file that was opened. */
  const of = (c: Context) => z.coerce.number().int().positive().safeParse(c.req.query("of")).data ?? null;

  app.get("/api/editor", (c) => c.json(editor.view()));
  app.post("/api/editor", async (c) => {
    const input = await read(c, z.object({ editor: which, key }));
    return c.json(await editor.connect(input.editor, input.key));
  });
  const one = async (c: Context) => (await read(c, z.object({ editor: which }))).editor;
  app.put("/api/editor", async (c) => c.json(editor.choose(await one(c))));
  app.post("/api/editor/test", async (c) => c.json(await editor.test(await one(c))));
  app.post("/api/editor/remove", async (c) => c.json(editor.disconnect(await one(c))));
  app.post("/api/editor/open", async (c) => c.json(await editor.open(await one(c), c.req.header("origin"))));
  app.put("/api/editor/drafts", async (c) => {
    const input = await read(c, z.object({ editor: which, project, of: z.number().int().positive() }));
    editor.remember(input.editor, input.project, input.of);
    return c.json({ ok: true });
  });
  // The file itself is the request, as with films from a phone.
  app.post("/api/editor/photo", async (c) => c.json(await editor.keepPhoto(name(c, "photo"), of(c), new Uint8Array(await c.req.arrayBuffer()))));
  app.post("/api/editor/video", async (c) => c.json(await editor.keepVideo(name(c, "video"), of(c), c.req.raw.body as ReadableStream<Uint8Array> | null)));
}
