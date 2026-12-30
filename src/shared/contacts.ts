/** The customers of the business, and the letters they get. Shared by the server and the web interface. */
import type { Found, FoundInput } from "./sales.ts";

/** The length comes first. Without it, a text of a million letters would keep the app busy for minutes. */
export const ADDRESS = /^(?=.{3,254}$)[^\s@<>(),;:"[\]\\]+@[^\s@<>(),;:"[\]\\]+\.[^\s@<>(),;:"[\]\\]{2,}$/;

/** yes: said yes to emails. no: nobody knows of a yes. stopped: asked for no more, which counts more than any yes. */
export const PERMISSIONS = { yes: "May get emails", no: "No permission yet", stopped: "Wants no emails" } as const;
export type Permission = keyof typeof PERMISSIONS;
export const PERMISSION_KEYS = Object.keys(PERMISSIONS) as [Permission, ...Permission[]];
export const CONTACT_SORTS = { new: "Newest first", name: "By name", order: "Last purchase first" } as const;
export type ContactSort = keyof typeof CONTACT_SORTS;

export interface ContactInput {
  name: string;
  /** For "Hello Ana". Without it, letters use the whole name. */
  greeting: string;
  email: string;
  phone: string;
  note: string;
  groups: string[];
  agreed: boolean;
  /** How this person agreed, in the owner's words. */
  how: string;
  /** A day such as "2026-10-03". */
  lastOrder: string | null;
  /** How this person found the business. null: nobody knows, or nobody asked. Left out: it stays as it is. */
  found?: FoundInput | null;
}
export interface Contact extends ContactInput {
  id: number;
  found: Found | null;
  permission: Permission;
  agreedLocal: string | null;
  way: "hand" | "file" | "inbox" | "form";
  /** Where this person wrote a comment, and under which name. */
  network: string | null;
  networkName: string | null;
  handle: string | null;
  addedLocal: string;
}
export type LetterStatus = "waiting" | "sending" | "sent" | "failed" | "unknown" | "optedout" | "cancelled" | "skipped";
export interface SentLetter { id: number; subject: string; status: LetterStatus; local: string; error: string | null }
export interface ContactPage {
  contacts: Contact[];
  total: number;
  /** Among those that the other filters leave. */
  counts: Record<Permission | "all", number>;
  groups: { name: string; count: number }[];
}

export const GROUP_LENGTH = 60;
export const MAX_GROUPS = 20;
/** "Regulars" and "regulars" are one group, and the first way to write it stays. */
export function cleanGroups(names: string[]): string[] {
  const found = new Map<string, string>();
  for (const n of names.map((n) => n.replace(/\s+/g, " ").trim().slice(0, GROUP_LENGTH)).filter(Boolean)) if (!found.has(n.toLowerCase())) found.set(n.toLowerCase(), n);
  return [...found.values()].slice(0, MAX_GROUPS);
}

/** For searching: "Ștefan" is found with "stefan". */
export const fold = (text: string): string => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/* Files */

export const COLUMNS = {
  skip: "Leave out", email: "Email address", name: "Name", first: "First name", last: "Last name", greeting: "Name for the greeting", phone: "Phone number", groups: "Groups",
  lastOrder: "Last purchase", agreed: "Agreed to emails (yes or no)", how: "How they agreed", note: "Note",
} as const;
export type Column = keyof typeof COLUMNS;
export const COLUMN_KEYS = Object.keys(COLUMNS) as [Column, ...Column[]];
export type DayOrder = "dmy" | "mdy";

export interface ImportOptions {
  columns: Column[];
  /** The first line has the names of the columns. */
  header: boolean;
  order: DayOrder;
  /** all: everybody in the file said yes. column: the file says who did. none: nobody knows. */
  agreed: "all" | "column" | "none";
  how: string;
  /** They joined just now, so a welcome email may go to them. */
  isNew: boolean;
  /** Everybody in the file gets this group too. */
  group: string;
}
export interface ImportResult { added: number; updated: number; problems: string[] }
export const MAX_PEOPLE = 20_000;

/** Reads what Excel, Google Sheets and shop systems save as CSV. */
export function parseTable(raw: string): string[][] {
  let text = raw.replace(/^\uFEFF/, "");
  const named = /^sep=(.)\r?\n/i.exec(text);
  if (named) text = text.slice(named[0].length);
  const mark = named?.[1] ?? separator(text);
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const endCell = () => {
    // Our own file, and some others, protect cells from Excel with an apostrophe.
    row.push(cell.trim().replace(/^'(?=[=+\-@])/, ""));
    cell = "";
  };
  const endRow = () => {
    endCell();
    if (row.some(Boolean)) rows.push(row);
    row = [];
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false;
    } else if (c === '"' && !cell.trim()) { quoted = true; cell = ""; }
    else if (c === mark) endCell();
    else if (c === "\n") endRow();
    else if (c !== "\r") cell += c;
    else if (text[i + 1] !== "\n") endRow();
  }
  endRow();
  return rows;
}

function separator(text: string): string {
  const lines = text.split(/\r\n|\n|\r/).filter((l) => l.trim()).slice(0, 20).map((l) => l.replace(/"(?:[^"]|"")*"/g, ""));
  const marks = [",", ";", "\t", "|"].map((m) => ({ m, n: lines.filter((l) => l.includes(m)).length, first: (lines[0] ?? "").split(m).length }));
  marks.sort((a, b) => b.n - a.n || b.first - a.first);
  return marks[0]!.n ? marks[0]!.m : ",";
}

const HEADERS: [Column, RegExp][] = [
  ["how", /how (they|he|she|you)? ?agreed|consent (source|text)|source of consent/],
  ["agreed", /consent|agreed|opt.?in|subscrib|accepts|permission|einwilligung|consimt|acord/],
  ["email", /e-?mail|correo|courriel|^mail$/],
  ["lastOrder", /last.{0,12}(order|purchase|visit|sale|bought)|letzte.{0,3} (bestellung|kauf|einkauf)|ultima.{0,4}(comanda|compra|vizita|achizitie)|derni.re (commande|visite)/],
  ["phone", /phone|mobile|^tel|telefon|handy|telephone|celular|whatsapp/],
  ["greeting", /greeting|salutation|nickname/],
  ["first", /first|given|vorname|prenom|prenume|forename/],
  ["last", /last.?name|surname|family|nachname|cognome|apellido|nume de familie/],
  ["groups", /group|tags?$|segment|category|gruppe|grup/],
  ["note", /^notes?$|comment|remark|notiz|observat/],
  ["name", /name|^nom|^nume|nombre|customer|kunde|client/],
];

export const isHeader = (table: string[][]): boolean => {
  const [first, ...rest] = table;
  if (!first || first.some((c) => ADDRESS.test(c))) return false;
  return rest.slice(0, 20).some((r) => r.some((c) => ADDRESS.test(c))) || first.filter((c) => HEADERS.some(([, r]) => r.test(fold(c)))).length > 1;
};

/** What each column probably is, from its name and from what stands in it. */
export function guessColumns(table: string[][], header: boolean): Column[] {
  const width = Math.max(0, ...table.slice(0, 50).map((r) => r.length));
  const body = table.slice(header ? 1 : 0, 51);
  const used = new Set<Column>();
  const take = (c: Column): Column => {
    if (c === "skip" || used.has(c)) return "skip";
    used.add(c);
    return c;
  };
  const names = Array.from({ length: width }, (_, i): Column => {
    const title = header ? fold(table[0]![i] ?? "") : "";
    return title ? take(HEADERS.find(([, r]) => r.test(title))?.[0] ?? "skip") : "skip";
  });
  return names.map((c, i) => {
    if (c !== "skip") return c;
    const cells = body.map((r) => r[i] ?? "").filter(Boolean);
    if (cells.length && cells.filter((x) => ADDRESS.test(x)).length > cells.length / 2) return take("email");
    if (!header && cells.length && cells.every((x) => /^[\p{L}\p{M} .'’-]+$/u.test(x))) return take("name");
    return "skip";
  });
}

const DAY = /^(?:(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})|(\d{1,2})([-/.])(\d{1,2})[-/.](\d{4}|\d{2}))(?:[T ,].*)?$/;
/** "2026-10-03" for a real day, null for anything else. With dots, the day always comes first. */
export function readDay(text: string, order: DayOrder): string | null {
  const m = DAY.exec(text.trim());
  if (!m) return null;
  const [y, a, b] = m[1] ? [m[1], m[2]!, m[3]!] : [m[7]!.length === 2 ? `20${m[7]}` : m[7]!, m[4]!, m[6]!];
  const [month, day] = m[1] ? [a, b] : m[5] === "." || order === "dmy" ? [b, a] : [a, b];
  const iso = `${y}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
  const at = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(at.getTime()) && at.toISOString().slice(0, 10) === iso ? iso : null;
}
/** Which part of "03/10/2026" is the day. "either" when the file does not tell. */
export function dayOrder(cells: string[]): DayOrder | "either" {
  const parts = cells.flatMap((c) => { const m = DAY.exec(c.trim()); return m?.[4] && m[5] !== "." ? [[+m[4], +m[6]!] as const] : []; });
  if (!parts.length || parts.some(([a]) => a > 12)) return "dmy";
  return parts.some(([, b]) => b > 12) ? "mdy" : "either";
}

const YES = /^(yes|y|true|1|x|ja|j|oui|o|si|sí|da|sim|tak|subscribed|agreed|ok|✓|✔)$/i;

export interface ImportPerson extends Omit<ContactInput, "groups"> { groups: string[] }

/** The people in a file, and what could not be used. The screen shows this before anything is saved, and the server reads it the same way. */
export function readPeople(table: string[][], o: ImportOptions, today: string): { people: ImportPerson[]; problems: string[] } {
  const people: ImportPerson[] = [];
  const problems: string[] = [];
  const at = (c: Column) => o.columns.indexOf(c);
  for (const [i, row] of table.entries()) {
    if (i === 0 && o.header) continue;
    const cell = (c: Column) => (at(c) < 0 ? "" : (row[at(c)] ?? "").trim());
    const line = `Line ${i + 1}`;
    const email = cell("email").replace(/^mailto:/i, "").toLowerCase();
    const name = (cell("name") || [cell("first"), cell("last")].filter(Boolean).join(" ")).slice(0, 200);
    const phone = cell("phone").slice(0, 60);
    if (email && !ADDRESS.test(email)) {
      problems.push(`${line}: “${email.slice(0, 60)}” is not an email address.`);
      continue;
    }
    if (!email && !name && !phone) {
      problems.push(`${line}: no name, address or phone number.`);
      continue;
    }
    const day = cell("lastOrder");
    const lastOrder = day ? readDay(day, o.order) : null;
    const wrong = !!day && (lastOrder === null || lastOrder > today);
    if (wrong) problems.push(`${line}: the day “${day.slice(0, 30)}” was left out.`);
    const how = (cell("how") || o.how).trim().slice(0, 300);
    people.push({
      name, greeting: (cell("greeting") || cell("first")).slice(0, 100), email, phone, note: cell("note").slice(0, 5000), lastOrder: wrong ? null : lastOrder,
      groups: cleanGroups([...cell("groups").split(/[;,|]/), o.group]), agreed: !!email && (o.agreed === "all" || (o.agreed === "column" && YES.test(cell("agreed")))), how,
    });
  }
  return { people, problems };
}

/* Letters */

export const LETTER_KINDS = { welcome: "Welcome", winback: "We miss you", once: "One email to a group" } as const;
export type LetterKind = keyof typeof LETTER_KINDS;
export const LETTER_KIND_KEYS = Object.keys(LETTER_KINDS) as [LetterKind, ...LetterKind[]];
export const SUBJECT_LENGTH = 200;
export const LETTER_LENGTH = 20_000;
/** When more people than this are due at once, the app asks even if it may send by itself. */
export const AT_ONCE = 20;

/** Puts the name of one person in. Without a name, "Hello {{name}}," becomes "Hello,". */
export function fillName(text: string, name: string): string {
  // Some names were chosen by strangers on a social network, so nothing in them may work as a link or as formatting.
  const clean = name.replace(/[<>[\]()*_`#~|\\\p{Cc}]/gu, "").replace(/\s+/g, " ").trim();
  if (clean) return text.replaceAll("{{name}}", () => clean);
  return text.replace(/(^|\n)\{\{name\}\}[,!:]?[ \t]*(\p{L}?)/gu, (_, start: string, letter: string) => start + letter.toUpperCase()).replace(/,?[ \t]*\{\{name\}\}/g, "");
}

export interface LetterInput {
  kind: LetterKind;
  subject: string;
  text: string;
  /** null: everybody who agreed. */
  group: string | null;
  /** welcome: days after joining. winback: days after the last purchase. */
  days: number;
}
export interface DuePerson { id: number; name: string; email: string; /** The day on which they joined or bought last. */ day: string | null }
export interface FollowUp extends LetterInput {
  id: number;
  on: boolean;
  /** Sends without asking. */
  auto: boolean;
  sentLocal: string | null;
  due: DuePerson[];
  dueTotal: number;
  /** Stands for exactly these people and this text. It goes back with the owner's yes. */
  check: string;
  /** What the first of them gets. */
  example: { subject: string; text: string };
  /** Its links to the own website carry a mark. */
  marked: boolean;
  /** Everybody it is meant for, whether due or not. */
  reach: number;
  counts: { sent: number; waiting: number; failed: number; stopped: number };
  failed: { name: string; address: string; error: string }[];
}
export interface FollowUpPage {
  followups: FollowUp[];
  accounts: { id: number; label: string; address: string }[];
  /** The mail account that sends. null: none is connected. */
  accountId: number | null;
  daily: number;
  sentToday: number;
  problem: string | null;
  hasAi: boolean;
  /** How many people may get emails. */
  allowed: number;
  /** For the first words of a new email. */
  business: string;
  /** How somebody stops the emails: with a link, or by answering, because a computer at home has no public address. */
  stop: "link" | "reply";
  groups: { name: string; count: number }[];
}
/** Something to begin with, so that nobody has to start from an empty box. */
export function firstLetter(kind: LetterKind, business: string): { subject: string; text: string } {
  const end = business ? `\n\n${business}` : "";
  if (kind === "welcome") return { subject: business ? `Welcome to ${business}` : "Welcome", text: `Hello {{name}},\n\nthank you for joining us. We are glad that you are here.\n\nIf you have a question, just answer this email.${end}` };
  if (kind === "winback") return { subject: "It has been a while, {{name}}", text: `Hello {{name}},\n\nwe have not seen you for some time, and we would love to welcome you again.\n\nIs there anything we can do for you? Just answer this email.${end}` };
  return { subject: "", text: `Hello {{name}},\n\n${end}` };
}
export interface WrittenLetter { subject: string; text: string; /** Numbers and addresses that stand nowhere in the material. */ verify: string[]; cost: number | null }
