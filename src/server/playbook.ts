import type { Ctx } from "./context.ts";
import { all } from "./db.ts";

/** So many go to the writer. More would only make every text the same. */
const MOST = 8;

/** What the business has learned from its own posts, for everything that writes or plans. The words of the owner come first. */
export const playbook = (ctx: Ctx): string[] =>
  all<{ rule: string }>(ctx.db, "SELECT rule FROM lessons WHERE gone = 0 AND rule <> '' ORDER BY own DESC, id DESC LIMIT ?", MOST).map((l) => l.rule);
