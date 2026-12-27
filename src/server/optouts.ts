import { ADDRESS } from "../shared/contacts.ts";
import { audit, type Ctx, UserError } from "./context.ts";
import { all, one, run } from "./db.ts";

/** People who asked for no more email. The app checks this list itself, so no tool can forget it. */
export const isOptedOut = (ctx: Ctx, address: string): boolean => one(ctx.db, "SELECT 1 FROM optouts WHERE address = ?", address.trim().toLowerCase()) !== undefined;

export interface OptOut { address: string; at: number; source: string }
export const listOptOuts = (ctx: Ctx): OptOut[] => all<OptOut>(ctx.db, "SELECT address, at, source FROM optouts ORDER BY at DESC, address");

export function addOptOut(ctx: Ctx, address: string, source: "person" | "owner"): void {
  const clean = address.trim().toLowerCase();
  if (!ADDRESS.test(clean)) throw new UserError("This is not a valid email address.");
  const { changes } = run(ctx.db, "INSERT INTO optouts VALUES (?, ?, ?) ON CONFLICT DO NOTHING", clean, ctx.now(), source);
  for (const table of ["tool_mail", "letters"]) run(ctx.db, `UPDATE ${table} SET status = 'optedout', text = '' WHERE address = ? AND status = 'waiting'`, clean);
  if (changes) audit(ctx, source === "person" ? "reader" : "user", "optout.added");
}

/** For someone who changed their mind and asked to be back. */
export function removeOptOut(ctx: Ctx, address: string): void {
  if (run(ctx.db, "DELETE FROM optouts WHERE address = ?", address.trim().toLowerCase()).changes) audit(ctx, "user", "optout.removed");
}
