import { createHash } from "node:crypto";
import net from "node:net";
import { z } from "zod";
import type { ToolBlock, ToolManifest, ToolPackage } from "../../shared/tools.ts";
import { UserError } from "../context.ts";

const id = z.string().regex(/^[a-z][a-z0-9_-]{1,39}$/, "use 2 to 40 small letters, digits, - or _");
const key = z.string().regex(/^[a-z][a-z0-9_]{0,39}$/i, "use letters, digits and _");
const short = z.string().trim().min(1).max(120);

const field = z.strictObject({
  key, label: short, type: z.enum(["text", "textarea", "number", "checkbox", "select", "datetime", "url", "secret", "hidden"]),
  required: z.boolean().optional(), help: z.string().max(400).optional(), placeholder: z.string().max(200).optional(), value: z.string().max(2000).optional(),
  options: z.array(z.strictObject({ value: z.string().max(200), label: z.string().max(200) })).max(100).optional(),
});
const fields = (max: number) => z.array(field).max(max).refine((l) => new Set(l.map((f) => f.key)).size === l.length, "two fields have the same key");

/** "api.example.com" or "{setting}". Only names of public sites, no paths and no numbers. */
const host = z.string().max(200).refine((h) => /^\{[a-z][a-z0-9_]*\}$/i.test(h) || (/^(?=.{4,200}$)([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/.test(h) && !net.isIP(h) && !/\.(local|localhost|internal|lan|home|test)$/.test(h)), "write only the name of a public site, such as api.example.com");

const limits = z.strictObject({
  text: z.number().int().min(1).max(1_000_000), textWithMedia: z.number().int().min(1).optional(), count: z.enum(["graphemes", "units"]).optional(), linkLength: z.number().int().min(1).max(500).optional(),
  media: z.number().int().min(0).max(20), mediaTypes: z.array(z.string().max(60)).max(20), mediaSize: z.number().int().min(0).max(50_000_000), needsMedia: z.boolean().optional(), needsTitle: z.boolean().optional(),
});

export const manifestSchema = z.strictObject({
  format: z.literal(1), id, name: z.string().trim().min(2).max(60), description: z.string().trim().min(5).max(300), kind: z.enum(["code", "connector", "recipe"]),
  permissions: z.strictObject({ email: z.boolean(), posts: z.boolean(), business: z.boolean(), ai: z.boolean(), web: z.array(host).max(10), pages: z.boolean(), tools: z.boolean() }).partial().default({}),
  settings: fields(20).default([]),
  pages: z.array(z.strictObject({ id, title: z.string().trim().min(1).max(40), hidden: z.boolean().optional() })).max(12).default([]),
  actions: z.array(z.strictObject({ id, title: short, description: z.string().trim().min(5).max(400), sends: z.boolean().optional(), input: fields(30).default([]) })).max(40).default([]),
  schedules: z.array(z.strictObject({
    action: id, title: short, every: z.enum(["hour", "day", "week", "month"]), at: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional(), weekday: z.number().int().min(1).max(7).optional(), day: z.number().int().min(1).max(28).optional(),
  })).max(10).default([]),
  connector: z.strictObject({ network: id, name: z.string().trim().min(2).max(60), limits, guide: z.array(z.string().max(300)).max(12), changes: z.array(z.enum(["edit", "remove"])).max(2).optional() }).optional(),
  recipe: z.strictObject({ instructions: z.string().trim().min(20).max(10_000) }).optional(),
});

const LIMIT = 300_000;

export function readPackage(input: { manifest: unknown; code?: unknown; tests?: unknown }): ToolPackage {
  let raw = input.manifest;
  if (typeof raw === "string") {
    try {
      raw = JSON.parse(raw);
    } catch (e) {
      throw new UserError(`tool.json is not valid JSON: ${(e as Error).message}`);
    }
  }
  const parsed = manifestSchema.safeParse(raw);
  if (!parsed.success) throw new UserError(`tool.json is not correct.\n${z.prettifyError(parsed.error)}`);
  const m = parsed.data as ToolManifest;
  const code = typeof input.code === "string" ? input.code : "";
  const tests = typeof input.tests === "string" ? input.tests : "";
  if (code.length > LIMIT || tests.length > LIMIT) throw new UserError("The tool is too large. Keep the code under 300,000 characters.");

  const wrong: string[] = [];
  const twice = (list: string[], what: string) => new Set(list).size !== list.length && wrong.push(`Two ${what} have the same id.`);
  twice(m.actions.map((a) => a.id), "actions");
  twice(m.pages.map((p) => p.id), "pages");
  for (const a of m.actions) for (const f of a.input) {
    if (f.type === "secret") wrong.push(`Action ${a.id}: "secret" is only for settings.`);
    if (f.type === "select" && !f.options?.length) f.options = [];
  }
  for (const s of m.schedules) {
    const a = m.actions.find((x) => x.id === s.action);
    if (!a && m.kind !== "recipe") wrong.push(`The schedule "${s.title}" uses an unknown action: ${s.action}.`);
    if (a?.input.some((f) => f.required)) wrong.push(`The schedule "${s.title}" uses an action with required input, but nobody is there to fill it in.`);
  }
  for (const h of m.permissions.web ?? []) {
    const setting = /^\{(.+)\}$/.exec(h)?.[1];
    if (setting && m.settings.find((f) => f.key === setting)?.type !== "url") wrong.push(`permissions.web uses {${setting}}, so there must be a setting "${setting}" of type "url".`);
  }
  if (m.kind === "recipe") {
    if (!m.recipe) wrong.push('A recipe needs "recipe": { "instructions": "..." }.');
    if (m.permissions.email || m.permissions.web?.length) wrong.push("A recipe cannot send email or contact web addresses by itself. It can use other tools for that.");
    if (m.actions.length || m.pages.length || code) wrong.push("A recipe has only instructions and schedules: no actions, pages or code.");
    // One fixed action, so that a recipe is run, scheduled and listed like every other tool.
    m.actions = [{ id: "run", title: "Run now", description: "Runs the instructions of this recipe.", input: [] }];
    m.schedules = m.schedules.map((s) => ({ ...s, action: "run" }));
  } else {
    if (m.recipe) wrong.push('"recipe" belongs to the kind "recipe".');
    if (m.permissions.pages || m.permissions.tools) wrong.push('The permissions "pages" and "tools" are only for recipes.');
    if (!code.trim()) wrong.push("code.js is empty.");
    if (!tests.trim()) wrong.push("tests.js is empty. Every tool needs tests.");
  }
  if (m.kind === "code" && !m.pages.length) wrong.push("A code tool needs at least one page.");
  if (m.kind === "connector") {
    if (!m.connector) wrong.push('A connector needs "connector": { network, name, limits, guide }.');
    const odd = m.settings.find((f) => !["text", "textarea", "number", "checkbox", "url", "secret"].includes(f.type));
    if (odd) wrong.push(`Setting ${odd.key}: a connector cannot use the type "${odd.type}".`);
    if (!m.permissions.web?.length) wrong.push("A connector needs permissions.web with the address of the network.");
  } else if (m.connector) wrong.push('"connector" belongs to the kind "connector".');
  if (wrong.length) throw new UserError(wrong.join("\n"));
  return { manifest: m, code, tests };
}

/** The same content always has the same fingerprint, on the computer and on the VPS. */
export const packageHash = (p: ToolPackage): string => createHash("sha256").update(JSON.stringify([p.manifest, p.code, p.tests])).digest("hex");

const text = (max: number) => z.union([z.string(), z.number(), z.boolean(), z.null()]).optional().transform((v) => String(v ?? "").slice(0, max));
const data = z.record(z.string(), z.unknown()).optional();
const button = z.object({ label: z.string().min(1).max(80), action: z.string().max(40).optional(), input: data, page: z.string().max(40).optional(), params: data, style: z.enum(["primary", "normal", "danger"]).optional(), ask: z.string().max(400).optional() })
  .refine((b) => !!b.action !== !!b.page, 'a button needs either "action" or "page"');
const cell = z.unknown().transform((v) => (v && typeof v === "object" ? JSON.stringify(v) : String(v ?? "")).slice(0, 2000));
const options = z.array(z.object({ value: text(200), label: text(200) })).max(500);
const block = z.discriminatedUnion("type", [
  z.object({ type: z.literal("text"), text: text(20_000) }),
  z.object({ type: z.literal("notice"), tone: z.enum(["info", "good", "warn", "bad"]).optional(), text: text(4000) }),
  z.object({ type: z.literal("stats"), items: z.array(z.object({ label: text(80), value: text(80) })).max(12) }),
  z.object({ type: z.literal("bars"), title: text(120), items: z.array(z.object({ label: text(80), value: z.number() })).max(60) }),
  z.object({ type: z.literal("card"), title: text(200), text: text(50_000) }),
  z.object({
    type: z.literal("table"), title: text(120), empty: text(400), columns: z.array(z.object({ key: z.string().max(60), label: text(80) })).min(1).max(12),
    rows: z.array(z.looseObject({ buttons: z.array(button).max(6).optional() })).max(500),
  }).transform((t) => ({ ...t, rows: t.rows.map((r) => ({ ...Object.fromEntries(t.columns.map((c) => [c.key, cell.parse(r[c.key])])), ...(r.buttons && { buttons: r.buttons }) })) })),
  z.object({ type: z.literal("form"), title: text(120), action: z.string().max(40), submit: text(60), values: data, fixed: data, options: z.record(z.string(), options).optional() }),
  z.object({ type: z.literal("buttons"), items: z.array(button).max(12) }),
]);

/** Checks what a page returned. A wrong block is a mistake in the tool, and the message says where. */
export function readBlocks(m: ToolManifest, value: unknown): ToolBlock[] {
  const parsed = z.array(block).max(60).safeParse(value);
  if (!parsed.success) throw new Error(`The page returned something the app cannot show. ${z.prettifyError(parsed.error)}`);
  const buttons = parsed.data.flatMap((b) => (b.type === "buttons" ? b.items : b.type === "table" ? b.rows.flatMap((r) => (r as { buttons?: z.infer<typeof button>[] }).buttons ?? []) : []));
  const actions = [...parsed.data.flatMap((b) => (b.type === "form" ? [b.action] : [])), ...buttons.flatMap((b) => (b.action ? [b.action] : []))];
  const badAction = actions.find((a) => !m.actions.some((x) => x.id === a));
  if (badAction) throw new Error(`The page uses the action "${badAction}", which is not in tool.json.`);
  const sent = [...parsed.data.flatMap((b) => (b.type === "form" ? [{ action: b.action, keys: Object.keys({ ...b.fixed, ...b.values, ...b.options }) }] : [])), ...buttons.flatMap((b) => (b.action ? [{ action: b.action, keys: Object.keys(b.input ?? {}) }] : []))];
  for (const s of sent) {
    const known = m.actions.find((a) => a.id === s.action)!.input.map((f) => f.key);
    const lost = s.keys.find((k) => !known.includes(k));
    if (lost) throw new Error(`The page sends "${lost}" to the action "${s.action}", but tool.json does not list it in that action's input. Use the type "hidden" for ids.`);
  }
  const badPage = buttons.find((b) => b.page && !m.pages.some((p) => p.id === b.page));
  if (badPage) throw new Error(`The page links to "${badPage.page}", which is not in tool.json.`);
  return parsed.data as ToolBlock[];
}

/** Turns what came from a form, the assistant or a button into the declared fields. Anything else is dropped. */
export function readInput(list: { key: string; label: string; type: string; required?: boolean; value?: string; options?: { value: string }[] }[], input: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const f of list) {
    const raw = input[f.key] ?? f.value;
    const empty = raw === undefined || raw === null || raw === "" || (f.type === "checkbox" && raw !== true && raw !== "true");
    if (f.required && empty) throw new UserError(f.type === "checkbox" ? `Please confirm: ${f.label}` : `Fill in: ${f.label}`);
    if (f.type === "checkbox") out[f.key] = !empty;
    else if (empty) out[f.key] = f.type === "number" ? null : "";
    else if (f.type === "number") {
      const n = Number(raw);
      if (!Number.isFinite(n)) throw new UserError(`${f.label} must be a number.`);
      out[f.key] = n;
    } else {
      if (typeof raw === "object") throw new UserError(`${f.label} must be text.`);
      const t = String(raw).slice(0, 200_000);
      if (f.type === "datetime" && !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(t)) throw new UserError(`${f.label} must be a date and time.`);
      out[f.key] = t;
    }
  }
  return out;
}
