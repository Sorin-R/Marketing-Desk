/** Files, skills and spoken words for the chat. */
import type { Context, Hono } from "hono";
import { z } from "zod";
import type { Agent } from "./agent.ts";
import { addFile, addView, dropFile } from "./attachments.ts";
import { getBrain } from "./brain.ts";
import { type Ctx, UserError } from "./context.ts";
import { hearChat, howItHears } from "./llm/speech.ts";
import type { Llm } from "./llm/service.ts";
import { acceptIdea, dropIdea, ideaView, undoIdea } from "./skill-ideas.ts";
import { listSkills, readSkillFile, removeSkill, saveSkill, skillInput, skillVersions } from "./skills.ts";

export function attachRoutes(app: Hono, { ctx, llm, agent, read, param }: { ctx: Ctx; llm: Llm; agent: Agent; read: <T extends z.ZodType>(c: Context, schema: T) => Promise<z.infer<T>>; param: (c: Context) => number }): void {
  const file = async (c: Context): Promise<[string, Uint8Array]> => {
    const sent = (await c.req.formData().catch(() => null))?.get("file");
    if (!(sent instanceof File)) throw new UserError("Choose a file.");
    return [sent.name, new Uint8Array(await sent.arrayBuffer())];
  };
  app.post("/api/chats/files", async (c) => c.json(addFile(ctx, ...(await file(c)))));
  app.post("/api/chats/views", async (c) => c.json(addView(ctx, (await file(c))[1])));
  app.delete("/api/chats/files/:id", (c) => {
    dropFile(ctx, param(c));
    return c.json({ ok: true });
  });

  // Speaking instead of typing. The words only come back to the text field: the owner reads them, and sends them or not.
  app.get("/api/chats/voice", (c) => c.json(howItHears(llm)));
  app.post("/api/chats/voice", async (c) => c.json({ text: await hearChat(llm, (await file(c))[1], [getBrain(ctx).name], c.req.raw.signal) }));

  app.put("/api/chats/:id/skills", async (c) => c.json({ skills: agent.setSkills(param(c), (await read(c, z.object({ skills: z.array(z.number().int().positive()).max(50) }))).skills) }));
  app.get("/api/skills", (c) => c.json({ skills: listSkills(ctx) }));
  app.get("/api/skills/:id/versions", (c) => c.json({ versions: skillVersions(ctx, param(c)) }));
  app.post("/api/skills", async (c) => c.json(saveSkill(ctx, null, await read(c, skillInput))));
  // Only shows what is in the file. The owner reads it, and saves it or not.
  app.post("/api/skills/read", async (c) => c.json(readSkillFile(...(await file(c)))));
  app.put("/api/skills/:id", async (c) => c.json(saveSkill(ctx, param(c), await read(c, skillInput))));
  // What the assistant learnt in a chat. Only the owner makes a skill of it.
  app.get("/api/skill-ideas/:id", (c) => c.json(ideaView(ctx, param(c))));
  app.post("/api/skill-ideas/:id/save", async (c) => {
    const { seen, ...draft } = await read(c, skillInput.extend({ seen: z.number().int().nullable() }));
    return c.json(acceptIdea(ctx, param(c), draft, seen));
  });
  app.post("/api/skill-ideas/:id/back", (c) => c.json(undoIdea(ctx, param(c))));
  app.delete("/api/skill-ideas/:id", (c) => c.json(dropIdea(ctx, param(c))));
  app.delete("/api/skills/:id", (c) => {
    removeSkill(ctx, param(c));
    return c.json({ ok: true });
  });
}
