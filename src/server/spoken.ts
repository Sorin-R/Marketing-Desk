import type { Context, Hono } from "hono";
import { z } from "zod";
import type { SpokenPost } from "../shared/types.ts";
import { audit, type Ctx, UserError } from "./context.ts";
import { followIdea, HINT, missingForIdeas } from "./ideas.ts";
import type { Llm } from "./llm/service.ts";

/** A thought that the owner says or types in the browser becomes one draft for every channel. The phone has the same, over Telegram. */
export class Spoken {
  #ctx: Ctx;
  #llm: Llm;
  #stop = new AbortController();
  #work = new Set<Promise<unknown>>();

  constructor(ctx: Ctx, llm: Llm) {
    this.#ctx = ctx;
    this.#llm = llm;
  }
  idle = (): Promise<unknown> => Promise.allSettled([...this.#work]);
  async stop(): Promise<void> {
    this.#stop.abort();
    await this.idle();
  }

  /** The draft is finished even if the owner closes the page in the meantime. */
  write(words: string, media: number[]): Promise<SpokenPost> {
    const missing = missingForIdeas(this.#ctx, this.#llm);
    if (missing) throw new UserError(missing.replace(" in the app first", " first"), 409);
    if (this.#work.size) throw new UserError("One post is being written already. Wait a moment.", 409);
    const work = this.#write(words, media), quiet: Promise<unknown> = work.catch(() => undefined).finally(() => this.#work.delete(quiet));
    this.#work.add(quiet);
    return work;
  }
  async #write(words: string, media: number[]): Promise<SpokenPost> {
    const o = await followIdea(this.#ctx, this.#llm, { words, at: this.#ctx.now(), media, about: null, latest: null, screen: true }, this.#stop.signal);
    if (!o.post) throw new UserError(o.why === HINT ? "This does not sound like an idea for a post. Say what the post should be about, for example “We have a free table on Friday evening.”" : o.why);
    audit(this.#ctx, "user", "post.spoken", { id: o.post.id });
    return { postId: o.post.id, notes: o.notes };
  }
}

export function spokenRoutes(app: Hono<any>, spoken: Spoken, read: <T extends z.ZodType>(c: Context, schema: T) => Promise<z.infer<T>>): void {
  app.post("/api/posts/spoken", async (c) => {
    const { words, media } = await read(c, z.object({ words: z.string().trim().min(3, "Say or type what the post should be about.").max(8_000), media: z.array(z.number().int().positive()).max(10).default([]) }));
    return c.json(await spoken.write(words, media));
  });
}
