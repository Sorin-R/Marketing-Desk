import type { Context, Hono } from "hono";
import { z } from "zod";
import {
  ADDRESS, cleanGroups, COLUMN_KEYS, type Contact, CONTACT_SORTS, type ContactInput, type ContactPage, type ContactSort, fold, GROUP_LENGTH, type ImportOptions, type ImportResult, type LetterStatus, MAX_GROUPS, MAX_PEOPLE,
  parseTable, type Permission, PERMISSION_KEYS, readDay, readPeople, type SentLetter,
} from "../shared/contacts.ts";
import { postName } from "../shared/find.ts";
import { TALK_KINDS } from "../shared/inbox.ts";
import { type Found, FOUND, FOUND_KEYS, type FoundInput, type FoundWay, MOST_MONEY, type Purchase } from "../shared/sales.ts";
import { utcToLocal } from "../shared/time.ts";
import { audit, type Ctx, getSettings, UserError } from "./context.ts";
import { all, one, run, transaction } from "./db.ts";
import { findNetwork } from "./networks.ts";
import { addOptOut, removeOptOut } from "./optouts.ts";
import { hasStopLink } from "./tools/mailer.ts";

export interface ContactRow {
  id: number; name: string; greeting: string; email: string | null; phone: string; note: string; agreed_at: number | null; agreed_how: string; joined_at: number | null; last_order: string | null;
  way: "hand" | "file" | "inbox" | "form"; network: string | null; handle: string | null; created_at: number; updated_at: number;
  found: FoundWay | null; found_network: string | null; found_post: number | null; found_name: string | null;
}
interface ViewRow extends ContactRow { stopped: number; permission: Permission; groups: string }

/** Every contact with its groups, and with what the app may do. Asking for no more email counts more than any yes. */
const CONTACTS = `SELECT c.*, CASE WHEN c.email IS NOT NULL AND EXISTS (SELECT 1 FROM optouts o WHERE o.address = c.email) THEN 'stopped' WHEN c.email IS NOT NULL AND c.agreed_at IS NOT NULL THEN 'yes' ELSE 'no' END AS permission,
  (SELECT json_group_array(name) FROM (SELECT name FROM contact_groups g WHERE g.contact_id = c.id ORDER BY name)) AS groups FROM contacts c`;

export const todayOf = (ctx: Ctx): string => utcToLocal(ctx.now(), getSettings(ctx).timezone).slice(0, 10);
export const networkName = (ctx: Ctx, network: string) => (findNetwork(ctx, network)?.name ?? network).replace(/ Pages?$/, "");
export const foundOf = (ctx: Ctx, r: Pick<ContactRow, "found" | "found_network" | "found_post" | "found_name">): Found | null =>
  r.found && { way: r.found, network: r.found_network, networkName: r.found_network && networkName(ctx, r.found_network), post: r.found_post, postName: r.found_name };

function view(ctx: Ctx, r: ViewRow, zone: string): Contact {
  return {
    id: r.id, name: r.name, greeting: r.greeting, email: r.email ?? "", phone: r.phone, note: r.note, groups: JSON.parse(r.groups) as string[], agreed: r.agreed_at !== null, how: r.agreed_how,
    agreedLocal: r.agreed_at === null ? null : utcToLocal(r.agreed_at, zone), lastOrder: r.last_order, permission: r.permission, way: r.way,
    network: r.network, networkName: r.network && networkName(ctx, r.network), handle: r.handle, addedLocal: utcToLocal(r.created_at, zone), found: foundOf(ctx, r),
  };
}

/** The digits alone too, because nobody remembers how a phone number was written. */
const searchText = (c: Pick<ContactRow, "name" | "greeting" | "email" | "phone" | "note" | "handle">) => fold([c.name, c.greeting, c.email, c.phone, c.phone.replace(/\D/g, ""), c.handle, c.note].filter(Boolean).join("\n"));
const like = (text: string) => `%${fold(text).replace(/[\\%_]/g, "\\$&")}%`;

export interface ContactFilter { q?: string; group?: string; permission?: Permission }
function where(f: ContactFilter): { sql: string; params: string[] } {
  const parts = [["search LIKE ? ESCAPE '\\'", f.q && like(f.q)], ["id IN (SELECT contact_id FROM contact_groups WHERE name = ?)", f.group], ["permission = ?", f.permission]].filter((p): p is [string, string] => !!p[1]);
  return { sql: parts.length ? `WHERE ${parts.map((p) => p[0]).join(" AND ")}` : "", params: parts.map((p) => p[1]) };
}
const ORDER: Record<ContactSort, string> = { new: "created_at DESC, id DESC", name: "name = '' , fold_name, id", order: "last_order IS NULL, last_order DESC, id DESC" };

export const listGroups = (ctx: Ctx, allowed = false): { name: string; count: number }[] =>
  all(ctx.db, `SELECT MIN(g.name) AS name, COUNT(*) AS count FROM contact_groups g${allowed ? ` JOIN (${CONTACTS}) c ON c.id = g.contact_id AND c.permission = 'yes'` : ""} GROUP BY g.name ORDER BY name`);

export function findContacts(ctx: Ctx, f: ContactFilter & { sort?: ContactSort; limit: number }): ContactPage {
  const zone = getSettings(ctx).timezone;
  const wide = where({ ...f, permission: undefined });
  const counts = { all: 0, yes: 0, no: 0, stopped: 0 };
  for (const r of all<{ permission: Permission; n: number }>(ctx.db, `SELECT permission, COUNT(*) AS n FROM (${CONTACTS}) ${wide.sql} GROUP BY permission`, ...wide.params)) {
    counts[r.permission] = r.n;
    counts.all += r.n;
  }
  const narrow = where(f);
  // The searchable text begins with the name, without accents and in small letters.
  const rows = all<ViewRow>(ctx.db, `SELECT *, search AS fold_name FROM (${CONTACTS}) ${narrow.sql} ORDER BY ${ORDER[f.sort ?? "new"]} LIMIT ?`, ...narrow.params, f.limit);
  return { contacts: rows.map((r) => view(ctx, r, zone)), total: f.permission ? counts[f.permission] : counts.all, counts, groups: listGroups(ctx) };
}

function row(ctx: Ctx, id: number): ViewRow {
  const r = one<ViewRow>(ctx.db, `${CONTACTS} WHERE c.id = ?`, id);
  if (!r) throw new UserError("This person is no longer in your contacts.", 404);
  return r;
}
export const getContact = (ctx: Ctx, id: number): Contact => view(ctx, row(ctx, id), getSettings(ctx).timezone);

export function lettersTo(ctx: Ctx, id: number): SentLetter[] {
  const zone = getSettings(ctx).timezone;
  return all<{ id: number; subject: string; status: LetterStatus; at: number; error: string | null }>(ctx.db, "SELECT id, subject, status, COALESCE(sent_at, created_at) AS at, error FROM letters WHERE contact_id = ? AND status <> 'skipped' ORDER BY at DESC, id DESC LIMIT 50", id)
    .map(({ at, ...l }) => ({ ...l, local: utcToLocal(at, zone) }));
}

function setGroups(ctx: Ctx, id: number, names: string[]): void {
  for (const name of names) run(ctx.db, "INSERT INTO contact_groups VALUES (?, COALESCE((SELECT name FROM contact_groups WHERE name = ?2 LIMIT 1), ?2)) ON CONFLICT DO NOTHING", id, name);
}

type FoundColumns = Pick<ContactRow, "found" | "found_network" | "found_post" | "found_name">;
const NOT_KNOWN: FoundColumns = { found: null, found_network: null, found_post: null, found_name: null };

/** What the owner chose, with the words of the post, because those stay when the post is deleted. */
function readFound(ctx: Ctx, f: FoundInput | null, old: FoundColumns = NOT_KNOWN): FoundColumns {
  if (!f) return NOT_KNOWN;
  if (f.way !== "channel") return { ...NOT_KNOWN, found: f.way };
  if (!f.network) throw new UserError("Choose the network where this person found you.");
  const same = old.found === "channel" && old.found_network === f.network;
  if (same && old.found_post === f.post && (f.post !== null || old.found_name === (f.postName ?? null))) return { found: old.found, found_network: old.found_network, found_post: old.found_post, found_name: old.found_name };
  if (!findNetwork(ctx, f.network)) throw new UserError("The app does not know this network.");
  if (f.post === null) return { ...NOT_KNOWN, found: "channel", found_network: f.network };
  const post = one<{ title: string; text: string }>(ctx.db, "SELECT COALESCE(t.title, p.title) AS title, COALESCE(t.text, p.text) AS text FROM posts p JOIN post_targets t ON t.post_id = p.id AND t.network = ? WHERE p.id = ? LIMIT 1", f.network, f.post);
  if (!post) throw new UserError("This post is no longer in the app. Choose another one.");
  return { found: "channel", found_network: f.network, found_post: f.post, found_name: postName(post) };
}

function clean(ctx: Ctx, i: ContactInput) {
  const c = { ...i, name: i.name.replace(/\s+/g, " ").trim(), greeting: i.greeting.replace(/\s+/g, " ").trim(), email: i.email.trim().toLowerCase(), phone: i.phone.trim(), note: i.note.trim(), how: i.how.trim(), groups: cleanGroups(i.groups) };
  if (!c.name && !c.email && !c.phone) throw new UserError("Enter a name, an email address or a phone number.");
  if (c.email && !ADDRESS.test(c.email)) throw new UserError("This is not a valid email address.");
  if (c.agreed && !c.email) throw new UserError("Enter the email address to which this person said yes.");
  if (c.agreed && !c.how) throw new UserError("Write down how this person agreed, for example: signed up in the shop. You may have to prove it one day.");
  if (c.lastOrder !== null && (readDay(c.lastOrder, "dmy") !== c.lastOrder || c.lastOrder > todayOf(ctx))) throw new UserError("Enter the day of the last purchase. It cannot be in the future.");
  return c;
}

/** Somebody confirmed their address. What the owner wrote about them stays. Belongs into a transaction. */
export function contactFromForm(ctx: Ctx, i: { email: string; name: string; group: string; how: string }): void {
  const old = one<ContactRow>(ctx.db, "SELECT * FROM contacts WHERE email = ?", i.email), how = i.how.slice(0, 300), now = ctx.now();
  if (!old) {
    const id = insert(ctx, { name: i.name, greeting: "", email: i.email, phone: "", note: "", how, lastOrder: null, agreedAt: now, joinedAt: now }, { way: "form" });
    return setGroups(ctx, id, cleanGroups([i.group]));
  }
  write(ctx, { ...old, name: old.name || i.name, agreed_at: now, agreed_how: how, joined_at: old.agreed_at === null || old.joined_at === null ? now : old.joined_at });
  setGroups(ctx, old.id, cleanGroups([i.group]));
}

interface Where { way: ContactRow["way"]; network?: string; handle?: string; /** The post under which this person wrote. */ found?: FoundColumns }

export function createContact(ctx: Ctx, input: ContactInput, from: Where = { way: "hand" }): number {
  const c = clean(ctx, input);
  const now = ctx.now();
  if (c.email && one(ctx.db, "SELECT 1 FROM contacts WHERE email = ?", c.email)) throw new UserError(`${c.email} is in your contacts already.`, 409);
  return transaction(ctx.db, () => {
    const id = insert(ctx, { ...c, agreedAt: c.agreed ? now : null, joinedAt: c.agreed ? now : null }, from);
    setGroups(ctx, id, c.groups);
    return id;
  });
}

function insert(ctx: Ctx, c: Omit<ContactInput, "agreed" | "groups" | "found"> & { found?: FoundInput | null; agreedAt: number | null; joinedAt: number | null }, from: Where): number {
  const now = ctx.now();
  const r = { name: c.name, greeting: c.greeting, email: c.email || null, phone: c.phone, note: c.note, handle: from.handle ?? null };
  const f = from.found ?? readFound(ctx, c.found ?? null);
  return run(
    ctx.db, "INSERT INTO contacts (name, greeting, email, phone, note, search, agreed_at, agreed_how, joined_at, last_order, way, network, handle, created_at, updated_at, found, found_network, found_post, found_name) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    r.name, r.greeting, r.email, r.phone, r.note, searchText(r), c.agreedAt, c.agreedAt === null ? "" : c.how, c.joinedAt, c.lastOrder, from.way, from.network ?? null, r.handle, now, now, f.found, f.found_network, f.found_post, f.found_name,
  ).id;
}

function write(ctx: Ctx, r: ContactRow): void {
  run(
    ctx.db, "UPDATE contacts SET name = ?, greeting = ?, email = ?, phone = ?, note = ?, search = ?, agreed_at = ?, agreed_how = ?, joined_at = ?, last_order = ?, found = ?, found_network = ?, found_post = ?, found_name = ?, updated_at = ? WHERE id = ?",
    r.name, r.greeting, r.email, r.phone, r.note, searchText(r), r.agreed_at, r.agreed_at === null ? "" : r.agreed_how, r.joined_at, r.last_order, r.found, r.found_network, r.found_post, r.found_name, ctx.now(), r.id,
  );
}

export function updateContact(ctx: Ctx, id: number, input: ContactInput): void {
  const old = row(ctx, id);
  const c = clean(ctx, input);
  const now = ctx.now();
  if (c.email && one(ctx.db, "SELECT 1 FROM contacts WHERE email = ? AND id <> ?", c.email, id)) throw new UserError(`${c.email} belongs to another person in your contacts.`, 409);
  // The yes was given for one address. For a new address the owner confirms it anew, and it counts from today.
  const kept = old.agreed_at !== null && old.email === (c.email || null);
  const found = c.found === undefined ? {} : readFound(ctx, c.found, old);
  // A purchase that is written down counts more than a day that was typed in.
  const lastOrder = [c.lastOrder, purchasesOf(ctx, id)[0]?.day ?? null].filter((d) => d !== null).sort().at(-1) ?? null;
  transaction(ctx.db, () => {
    write(ctx, { ...old, name: c.name, greeting: c.greeting, email: c.email || null, phone: c.phone, note: c.note, agreed_at: !c.agreed ? null : kept ? old.agreed_at : now, agreed_how: c.how, joined_at: !c.agreed ? null : old.agreed_at !== null ? old.joined_at : now, last_order: lastOrder, ...found });
    run(ctx.db, "DELETE FROM contact_groups WHERE contact_id = ?", id);
    setGroups(ctx, id, c.groups);
  });
}

/** Everything about this person goes away. Only a wish for no more email stays, so that nobody writes to them after the next file. */
export function deleteContact(ctx: Ctx, id: number): void {
  row(ctx, id);
  transaction(ctx.db, () => {
    run(ctx.db, "UPDATE letters SET status = 'cancelled', text = '' WHERE contact_id = ? AND status = 'waiting'", id);
    run(ctx.db, "DELETE FROM contacts WHERE id = ?", id);
    forgetLetters(ctx);
  });
  audit(ctx, "user", "contact.deleted");
}

/** Who got the letters of deleted people. If a letter has a link to stop, its address stays, because the link must go on working. */
export function forgetLetters(ctx: Ctx): void {
  run(ctx.db, "UPDATE letters SET name = '', subject = '', address = CASE WHEN ? AND status IN ('sent', 'unknown') THEN address ELSE '' END WHERE contact_id IS NULL AND name || subject <> '' AND status <> 'sending'", Number(hasStopLink(ctx)));
}

/** The newest first. */
export const purchasesOf = (ctx: Ctx, id: number): Purchase[] => all(ctx.db, "SELECT id, day, amount FROM purchases WHERE contact_id = ? ORDER BY day DESC, id DESC", id);

/** This person bought something. The amount is in hundredths, and may be left out. */
export function addPurchase(ctx: Ctx, id: number, p: { day: string; amount: number | null }): void {
  const c = row(ctx, id);
  if (readDay(p.day, "dmy") !== p.day || p.day > todayOf(ctx)) throw new UserError("Enter the day of the purchase. It cannot be in the future.");
  transaction(ctx.db, () => {
    run(ctx.db, "INSERT INTO purchases (contact_id, day, amount, before, created_at) VALUES (?, ?, ?, ?, ?)", id, p.day, p.amount, c.last_order, ctx.now());
    if (c.last_order === null || c.last_order < p.day) write(ctx, { ...c, last_order: p.day });
  });
}

/** It was a mistake. The day of the last purchase goes back to what it was. */
export function removePurchase(ctx: Ctx, id: number, purchase: number): void {
  const c = row(ctx, id);
  const p = one<{ day: string; before: string | null }>(ctx.db, "SELECT day, before FROM purchases WHERE id = ? AND contact_id = ?", purchase, id);
  if (!p) throw new UserError("This purchase is no longer there. Load the page again.", 404);
  transaction(ctx.db, () => {
    run(ctx.db, "DELETE FROM purchases WHERE id = ?", purchase);
    // The next one still remembers what was true before both of them.
    run(ctx.db, "UPDATE purchases SET before = ? WHERE contact_id = ? AND before = ? AND id > ?", p.before, id, p.day, purchase);
    if (c.last_order === p.day) write(ctx, { ...c, last_order: [p.before, purchasesOf(ctx, id)[0]?.day ?? null].filter((d) => d !== null).sort().at(-1) ?? null });
  });
}

export function importContacts(ctx: Ctx, text: string, o: ImportOptions): ImportResult {
  const table = parseTable(text);
  if (o.agreed !== "none" && !o.how.trim() && !o.columns.includes("how")) throw new UserError("Write down how these people agreed, for example: newsletter form on our website.");
  if (table.length > MAX_PEOPLE + 1) throw new UserError(`One file can have up to ${MAX_PEOPLE.toLocaleString("en")} people. Please split it.`);
  if (!["email", "name", "first", "last", "phone"].some((c) => o.columns.includes(c as never))) throw new UserError("Choose which column has the email addresses or the names.");
  const { people, problems } = readPeople(table, o, todayOf(ctx));
  if (o.agreed !== "none" && people.some((p) => p.agreed && !p.how)) throw new UserError("Some people in the file agreed, but the file does not say how. Write it down for them.");
  const now = ctx.now();
  let added = 0;
  const updated = new Set<number>();
  const fresh = new Set<number>();
  transaction(ctx.db, () => {
    for (const p of people) {
      // Without an address, only the same name with the same number is surely the same person.
      const old = p.email ? one<ContactRow>(ctx.db, "SELECT * FROM contacts WHERE email = ?", p.email)
        : one<ContactRow>(ctx.db, "SELECT * FROM contacts WHERE name = ? AND phone = ? AND (phone <> '' OR email IS NULL) LIMIT 1", p.name, p.phone);
      if (!old) {
        const id = insert(ctx, { ...p, agreedAt: p.agreed ? now : null, joinedAt: p.agreed && o.isNew ? now : null }, { way: "file" });
        setGroups(ctx, id, p.groups);
        fresh.add(id);
        added++;
        continue;
      }
      // What the owner wrote by hand stays. The file only fills what is empty.
      const joins = p.agreed && old.agreed_at === null;
      write(ctx, {
        ...old, name: old.name || p.name, greeting: old.greeting || p.greeting, phone: old.phone || p.phone, note: old.note || p.note, last_order: [old.last_order, p.lastOrder].filter((d) => d !== null).sort().at(-1) ?? null,
        ...(joins && { agreed_at: now, agreed_how: p.how, joined_at: o.isNew ? now : null }),
      });
      setGroups(ctx, old.id, p.groups);
      if (!fresh.has(old.id)) updated.add(old.id);
    }
  });
  audit(ctx, "user", "contacts.imported", { count: added + updated.size });
  return { added, updated: updated.size, problems };
}

/** Puts everybody who fits the filters into a group, or takes them out of it. */
export function changeGroup(ctx: Ctx, f: ContactFilter, name: string, add: boolean): number {
  const [group] = cleanGroups([name]);
  if (!group) throw new UserError("Enter a name for the group.");
  const { sql, params } = where(f);
  const ids = all<{ id: number }>(ctx.db, `SELECT id FROM (${CONTACTS}) ${sql}`, ...params).map((r) => r.id);
  return transaction(ctx.db, () => {
    if (add) for (const id of ids) setGroups(ctx, id, [group]);
    else run(ctx.db, "DELETE FROM contact_groups WHERE name = ? AND contact_id IN (SELECT value FROM json_each(?))", group, JSON.stringify(ids));
    return ids.length;
  });
}

/** Everything the app knows, for a backup or another program. */
export function exportContacts(ctx: Ctx): string {
  const zone = getSettings(ctx).timezone;
  // Excel would run a cell that starts with one of these signs as a formula.
  const cell = (v: string) => { const s = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v; return /[",\r\n;]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s; };
  const rows = all<ViewRow>(ctx.db, `${CONTACTS} ORDER BY c.id`).map((r) => view(ctx, r, zone));
  const lines = [
    ["Name", "Name for the greeting", "Email address", "Phone number", "Groups", "Last purchase", "Agreed to emails", "How they agreed", "Agreed on", "Note", "How they found you"],
    ...rows.map((c) => [c.name, c.greeting, c.email, c.phone, c.groups.join("; "), c.lastOrder ?? "", c.permission === "stopped" ? "asked for no more" : c.permission, c.how, c.agreedLocal?.slice(0, 10) ?? "", c.note, c.found ? [c.found.networkName ?? FOUND[c.found.way], c.found.postName].filter(Boolean).join(": ") : ""]),
  ];
  return `\uFEFF${lines.map((l) => l.map(cell).join(",")).join("\r\n")}\r\n`;
}

/* From the Inbox */

/** Who in the contacts wrote this. Two people can have the same name on Facebook, so there a name alone proves nothing. */
export function contactOf(ctx: Ctx, network: string, author: string, saved: number | null): { id: number; name: string; sure: boolean } | null {
  if (!author) return null;
  const c = one<{ id: number; name: string; sure: number }>(ctx.db, "SELECT id, name, id = ?1 AS sure FROM contacts WHERE network = ?2 AND handle = ?3 ORDER BY sure DESC, id LIMIT 1", saved ?? 0, network, author);
  return c ? { id: c.id, name: c.name, sure: !!c.sure || author.startsWith("@") } : null;
}

/** Saves the person who wrote last. `same` is the contact that the owner recognised. */
export function contactFromTalk(ctx: Ctx, talk: number, same: number | null, group = ""): Contact {
  const t = one<{ network: string; author: string; text: string; at: number; kind: keyof typeof TALK_KINDS | null; contact_id: number | null; post: number | null; post_text: string }>(
    ctx.db, `SELECT a.network, c.author, c.text, c.at, t.kind, t.contact_id, p.text AS post_text,
       (SELECT pt.post_id FROM post_targets pt WHERE pt.account_id = p.account_id AND pt.remote_id = p.remote_id LIMIT 1) AS post FROM talks t JOIN comment_posts p ON p.id = t.post_id JOIN accounts a ON a.id = p.account_id JOIN comments c ON c.talk_id = t.id AND c.own = 0
     WHERE t.id = ? ORDER BY c.at DESC, c.id DESC LIMIT 1`, talk,
  );
  if (!t) throw new UserError("This conversation is no longer there. Load the page again.", 404);
  if (!t.author) throw new UserError("The network does not say who wrote this.");
  const known = contactOf(ctx, t.network, t.author, t.contact_id);
  const id = same ?? (known?.sure ? known.id : null);
  const { timezone } = getSettings(ctx);
  const chosen = id === null
    ? createContact(ctx, {
      name: t.author, greeting: "", email: "", phone: "", groups: [t.kind === "buyer" ? TALK_KINDS.buyer : "From the Inbox"], agreed: false, how: "", lastOrder: null, found: null,
      note: `${networkName(ctx, t.network)}, ${utcToLocal(t.at, timezone).slice(0, 10)}: ${t.text ? `“${t.text.slice(0, 1000)}”` : "a comment without words"}`,
    }, { way: "inbox", network: t.network, handle: t.author, found: t.post !== null ? readFound(ctx, { way: "channel", network: t.network, post: t.post }) : { found: "channel", found_network: t.network, found_post: null, found_name: t.post_text.trim() ? postName({ title: "", text: t.post_text }) : null } })
    : row(ctx, id).id;
  setGroups(ctx, chosen, cleanGroups([group]));
  run(ctx.db, "UPDATE talks SET contact_id = ? WHERE id = ?", chosen, talk);
  return getContact(ctx, chosen);
}

const text = (max: number) => z.string().max(max, "This text is too long.");
const input = z.object({ name: text(200), greeting: text(100), email: text(300), phone: text(60), note: text(5000), groups: z.array(text(GROUP_LENGTH)).max(MAX_GROUPS), agreed: z.boolean(), how: text(300), lastOrder: z.string().max(10).nullable(),
  found: z.object({ way: z.enum(FOUND_KEYS), network: z.string().max(60).nullable(), post: z.number().int().nullable(), postName: z.string().max(400).nullish() }).nullish() });
const purchase = z.object({ day: z.string().max(10), amount: z.number("Enter the amount as a number.").int().min(0, "An amount cannot be negative.").max(MOST_MONEY * 100, "This amount is too large.").nullable() });
const filter = z.object({ q: z.string().max(200).optional().catch(undefined), group: z.string().max(GROUP_LENGTH).optional().catch(undefined), permission: z.enum(PERMISSION_KEYS).optional().catch(undefined) });
/** For a change of many people at once. A filter that makes no sense must not turn into "everybody". */
const exactFilter = z.strictObject({ q: z.string().max(200).optional(), group: z.string().max(GROUP_LENGTH).optional(), permission: z.enum(PERMISSION_KEYS).optional() });

export function contactRoutes(app: Hono<any>, ctx: Ctx, read: <T extends z.ZodType>(c: Context, schema: T) => Promise<z.infer<T>>, param: (c: Context) => number): void {
  const whole = (id: number) => ({ contact: getContact(ctx, id), letters: lettersTo(ctx, id), purchases: purchasesOf(ctx, id) });
  app.get("/api/contacts", (c) => {
    const q = c.req.query();
    return c.json(findContacts(ctx, { ...filter.parse(q), sort: z.enum(Object.keys(CONTACT_SORTS) as [ContactSort]).catch("new").parse(q.sort), limit: z.coerce.number().int().min(1).max(1000).catch(50).parse(q.limit) }));
  });
  app.get("/api/contacts/export", (c) => {
    c.header("content-type", "text/csv; charset=utf-8");
    c.header("content-disposition", `attachment; filename="contacts-${todayOf(ctx)}.csv"`);
    return c.body(exportContacts(ctx));
  });
  app.post("/api/contacts", async (c) => c.json(whole(createContact(ctx, await read(c, input)))));
  app.post("/api/contacts/import", async (c) => {
    const i = await read(c, z.object({
      text: z.string().min(1, "The file is empty."), columns: z.array(z.enum(COLUMN_KEYS)).max(200), header: z.boolean(), order: z.enum(["dmy", "mdy"]), agreed: z.enum(["all", "column", "none"]), how: text(300), isNew: z.boolean(), group: text(GROUP_LENGTH),
    }));
    const { text: file, ...options } = i;
    return c.json(importContacts(ctx, file, options));
  });
  app.post("/api/contacts/group", async (c) => {
    const i = await read(c, z.object({ filter: exactFilter, name: text(GROUP_LENGTH), add: z.boolean() }));
    return c.json({ count: changeGroup(ctx, i.filter, i.name, i.add) });
  });
  app.get("/api/contacts/:id", (c) => c.json(whole(param(c))));
  app.put("/api/contacts/:id", async (c) => {
    updateContact(ctx, param(c), await read(c, input));
    return c.json(whole(param(c)));
  });
  app.delete("/api/contacts/:id", (c) => {
    deleteContact(ctx, param(c));
    return c.json({ ok: true });
  });
  app.post("/api/contacts/:id/purchases", async (c) => {
    addPurchase(ctx, param(c), await read(c, purchase));
    return c.json(whole(param(c)));
  });
  app.delete("/api/contacts/:id/purchases/:purchase", (c) => {
    removePurchase(ctx, param(c), Number(c.req.param("purchase")));
    return c.json(whole(param(c)));
  });
  app.post("/api/contacts/:id/email", async (c) => {
    const { on } = await read(c, z.object({ on: z.boolean() }));
    const { email } = getContact(ctx, param(c));
    if (!email) throw new UserError("This person has no email address here.");
    if (on) removeOptOut(ctx, email); else addOptOut(ctx, email, "owner");
    return c.json(whole(param(c)));
  });
  app.post("/api/inbox/:id/contact", async (c) => {
    const { same, group } = await read(c, z.object({ same: z.number().int().nullable().default(null), group: text(GROUP_LENGTH).default("") }));
    return c.json(contactFromTalk(ctx, param(c), same, group));
  });
}
