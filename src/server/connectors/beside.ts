import type { Options } from "../../shared/options.ts";
import { type ConnectorCtx, type Outgoing, PublishError } from "./types.ts";

/**
 * What belongs to a post that is online already, such as its cover or its subtitles. Nothing here may make the
 * post fail or send it again: when a step does not work, the owner reads why beside the post.
 */
export class Beside {
  #ctx: ConnectorCtx;
  #wrong: string[] = [];
  constructor(ctx: ConnectorCtx) {
    this.#ctx = ctx;
  }

  say(problem: string): void {
    this.#wrong.push(problem);
  }

  /** `missing`: what the owner has to live without, such as "Your cover is missing". Networks often need a moment before they know a new post, so a few tries are normal. */
  async step(name: string, missing: string, work: () => Promise<unknown>, waits = [5_000, 15_000, 30_000]): Promise<void> {
    const done = (this.#ctx.state.beside ??= {}) as Record<string, true>;
    if (done[name]) return;
    for (let i = 0; ; i++) {
      let problem: string;
      try {
        await work();
        done[name] = true;
        this.#ctx.saveState();
        return;
      } catch (e) {
        const known = e instanceof PublishError ? e : null;
        if (!known) console.error(`${name} beside a post failed unexpectedly:`, e);
        problem = known?.message ?? "Something unexpected happened.";
        if (known?.kind !== "retry" || known.login || i >= waits.length) return this.say(`${missing}. ${problem}`);
      }
      // The post is online, so closing the app now is no reason to send it again.
      if (!(await this.#ctx.sleep(waits[i]!).then(() => true, () => false))) return this.say(`${missing}, because the app was closed before that.`);
    }
  }

  get note(): string | undefined {
    return this.#wrong.length ? this.#wrong.join(" ") : undefined;
  }
}

/** The settings of a post with those that were asked when the channel was connected. A post from before the app knew settings has only the second kind. */
export const chosen = (post: Outgoing, asked: Options = {}): Options => ({ ...asked, ...post.options });
export const words = (o: Options, key: string): string => (typeof o[key] === "string" ? o[key].trim() : "");
export const names = (o: Options, key: string): string[] => (Array.isArray(o[key]) ? o[key].map((n) => n.replace(/^@/, "")) : []);
