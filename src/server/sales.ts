import type { Context, Hono } from "hono";
import { z } from "zod";
import { postName } from "../shared/find.ts";
import { siteOf } from "../shared/links.ts";
import { currencyFor, type FoundWay, isCurrency, SALES_PERIODS, type SalesRow, type SalesView, type Sources } from "../shared/sales.ts";
import { utcToLocal } from "../shared/time.ts";
import { listAccounts } from "./accounts.ts";
import { getBrain } from "./brain.ts";
import { foundOf, networkName } from "./contacts.ts";
import { audit, type Ctx, getSettings, saveSettings, UserError } from "./context.ts";
import { all, one } from "./db.ts";

const DAY = 86_400_000;

export const currencyOf = (ctx: Ctx): string => { const s = getSettings(ctx); return s.currency ?? currencyFor(s.timezone); };

/**
 * Who came from where. A person belongs to the place where they first found the business, and so does everything they buy.
 * That is simple, and never counts a purchase twice.
 */
export function salesRows(ctx: Ctx, days: number): SalesRow[] {
  const now = ctx.now();
  const { timezone } = getSettings(ctx);
  const since = now - days * DAY;
  const from = utcToLocal(since, timezone).slice(0, 10);
  const rows = all<{ found: FoundWay | null; found_network: string | null; found_post: number | null; found_name: string | null; people: number; bought: number; amount: number | null; sent_at: number | null }>(
    ctx.db,
    `SELECT found, found_network, found_post, MAX(found_name) AS found_name, SUM(created_at > ?1) AS people, SUM(COALESCE(last_order >= ?2, 0)) AS bought,
       SUM((SELECT SUM(amount) FROM purchases p WHERE p.contact_id = c.id AND p.day >= ?2)) AS amount,
       (SELECT MIN(sent_at) FROM post_targets t WHERE t.post_id = c.found_post AND t.network = c.found_network) AS sent_at
     FROM contacts c WHERE created_at > ?1 OR last_order >= ?2
     GROUP BY found, found_network, found_post, CASE WHEN found_post IS NULL THEN found_name END`,
    since, from,
  );
  return rows.flatMap(({ people, bought, amount, sent_at, ...r }) => {
    const found = foundOf(ctx, r);
    return found ? [{ key: JSON.stringify([r.found, r.found_network, r.found_post, r.found_post === null ? r.found_name : null]), found, sentLocal: sent_at === null ? null : utcToLocal(sent_at, timezone), people, bought, amount }] : [];
  }).sort((a, b) => b.bought - a.bought || b.people - a.people || a.key.localeCompare(b.key));
}

export function salesView(ctx: Ctx, days: number): SalesView {
  const { timezone, sites } = getSettings(ctx);
  const since = ctx.now() - days * DAY;
  const from = utcToLocal(since, timezone).slice(0, 10);
  // Whoever came from a file was a customer before, so nobody expects an answer there.
  const total = one<{ people: number; bought: number; unknown: number; amount: number | null }>(
    ctx.db,
    `SELECT COUNT(CASE WHEN created_at > ?1 THEN 1 END) AS people, COUNT(CASE WHEN last_order >= ?2 THEN 1 END) AS bought, COUNT(CASE WHEN created_at > ?1 AND found IS NULL AND way <> 'file' THEN 1 END) AS unknown,
       (SELECT SUM(amount) FROM purchases WHERE day >= ?2) AS amount FROM contacts`,
    since, from,
  )!;
  return { days, currency: currencyOf(ctx), sites, proposal: siteOf(getBrain(ctx).website) ?? "", ...total, rows: salesRows(ctx, days) };
}

/** The connected networks, those where something was published, and the newest posts there. */
export function sources(ctx: Ctx): Sources {
  const { timezone } = getSettings(ctx);
  const rows = all<{ id: number; network: string; title: string; text: string; at: number }>(
    ctx.db,
    `SELECT p.id, t.network, COALESCE(t.title, p.title) AS title, COALESCE(t.text, p.text) AS text, MIN(t.sent_at) AS at FROM post_targets t JOIN posts p ON p.id = t.post_id
     WHERE t.status IN ('sent', 'done', 'removed') AND t.sent_at IS NOT NULL GROUP BY p.id, t.network ORDER BY at DESC, p.id DESC LIMIT 300`,
  );
  const names = new Map([...listAccounts(ctx).map((a) => a.network), ...rows.map((r) => r.network)].map((id) => [id, networkName(ctx, id)]));
  return {
    networks: [...names].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name)),
    posts: rows.map((r) => ({ id: r.id, network: r.network, name: postName(r), local: utcToLocal(r.at, timezone) })),
  };
}

export function saveSites(ctx: Ctx, addresses: string[]): void {
  const sites = [...new Set(addresses.map((a) => {
    const site = siteOf(a);
    if (!site) throw new UserError(`“${a.trim().slice(0, 100)}” is not a website address. Write it like this: myshop.com`);
    return site;
  }))];
  saveSettings(ctx, { sites });
  audit(ctx, "user", sites.length ? "links.marked" : "links.unmarked", { sites });
}

export function salesRoutes(app: Hono<any>, ctx: Ctx, read: <T extends z.ZodType>(c: Context, schema: T) => Promise<z.infer<T>>): void {
  const days = z.coerce.number().refine((n) => (SALES_PERIODS as readonly number[]).includes(n)).catch(90);
  app.get("/api/sales", (c) => c.json(salesView(ctx, days.parse(c.req.query("days")))));
  app.get("/api/sales/sources", (c) => c.json({ ...sources(ctx), currency: currencyOf(ctx) }));
  app.put("/api/sales/settings", async (c) => {
    const i = await read(c, z.object({ sites: z.array(z.string().max(300)).max(10, "At most ten websites."), currency: z.string().refine(isCurrency, "The app does not know this currency.") }).partial());
    if (i.sites) saveSites(ctx, i.sites);
    if (i.currency) saveSettings(ctx, { currency: i.currency });
    return c.json({ ok: true });
  });
}
