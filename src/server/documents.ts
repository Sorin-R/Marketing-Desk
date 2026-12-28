/** Takes the words out of files that the owner adds to the chat. A file is only read. Nothing in it is ever run. */
import { inflateRawSync } from "node:zlib";
import { UserError } from "./context.ts";
import { decode, parsePage } from "./page.ts";

/** More of one file is not kept. This is about 200 pages. */
export const MOST_LETTERS = 400_000;
/** One part of a packed file, unpacked. A small file can hold gigabytes of nothing. */
const MOST_PART = 60_000_000;
const MOST_PARTS = 5_000;
const DAMAGED = "This file is damaged, so it cannot be read.";

export type Zip = Map<string, () => Buffer>;
export const isZip = (b: Uint8Array): boolean => b[0] === 0x50 && b[1] === 0x4b && b[2] === 3 && b[3] === 4;

/** Word, Excel and PowerPoint files are ZIP files. The list of what is inside stands at the end. */
export function openZip(bytes: Uint8Array): Zip {
  const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const end = b.lastIndexOf("PK\x05\x06", b.length, "latin1");
  if (end < 0 || end + 22 > b.length) throw new UserError(DAMAGED);
  const count = b.readUInt16LE(end + 10);
  if (count > MOST_PARTS) throw new UserError("This file has too many parts to be read here.");
  const zip: Zip = new Map();
  try {
    for (let i = 0, at = b.readUInt32LE(end + 16); i < count; i++) {
      if (b.readUInt32LE(at) !== 0x02014b50) throw new RangeError();
      const locked = (b.readUInt16LE(at + 8) & 1) === 1, method = b.readUInt16LE(at + 10), size = b.readUInt32LE(at + 20);
      const nameEnd = at + 46 + b.readUInt16LE(at + 28), place = b.readUInt32LE(at + 42);
      zip.set(b.toString("utf8", at + 46, nameEnd), () => {
        if (locked) throw new UserError("This file is protected with a password. Save a copy without one, and add that.");
        try {
          const from = place + 30 + b.readUInt16LE(place + 26) + b.readUInt16LE(place + 28);
          const part = b.subarray(from, from + size);
          if (method === 0) return part;
          if (method === 8) return inflateRawSync(part, { maxOutputLength: MOST_PART });
        } catch (e) {
          throw new UserError((e as { code?: string }).code === "ERR_BUFFER_TOO_LARGE" ? "This file is too large to be read here." : DAMAGED);
        }
        throw new UserError(DAMAGED);
      });
      at = nameEnd + b.readUInt16LE(at + 30) + b.readUInt16LE(at + 32);
    }
  } catch (e) {
    throw e instanceof UserError ? e : new UserError(DAMAGED);
  }
  return zip;
}

/** One sign of an XML file, without the short word before its name: "w:p" is "p". An empty one, such as <br/>, starts and ends at once. */
interface Mark { name: string; starts: boolean; ends: boolean; tag: string; text: string }
function* marks(xml: string): Generator<Mark> {
  const words = (text: string): Mark => ({ name: "", starts: false, ends: false, tag: "", text });
  for (let at = 0; at < xml.length; ) {
    const open = xml.indexOf("<", at);
    if (open !== at) yield words(decode(xml.slice(at, open < 0 ? undefined : open)));
    if (open < 0) return;
    const [until, plain] = xml.startsWith("<![CDATA[", open) ? ["]]>", true] : xml.startsWith("<!--", open) ? ["-->", false] : [">", null];
    const close = xml.indexOf(until, open);
    if (close < 0) return;
    at = close + until.length;
    if (plain === true) yield words(xml.slice(open + 9, close));
    if (plain !== null) continue;
    const tag = xml.slice(open + 1, close);
    const m = /^(\/?)(?:[\w.-]+:)?([\w.-]+)/.exec(tag);
    if (m) yield { name: m[2]!, starts: !m[1], ends: !!m[1] || tag.endsWith("/"), tag, text: "" };
  }
}
const attr = (tag: string, name: string): string => decode(new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(tag)?.slice(1).find((v) => v !== undefined) ?? "");

/** Collects words until there are enough. */
class Words {
  #parts: string[] = [];
  #length = 0;
  get full(): boolean { return this.#length > MOST_LETTERS; }
  add(text: string): void { if (!this.full) { this.#parts.push(text); this.#length += text.length; } }
  toString(): string { return this.#parts.join(""); }
}

const part = (zip: Zip, name: string): string => zip.get(name)?.().toString("utf8") ?? "";
/** Which part another part means by "rId3". */
function links(zip: Zip, of: string): Map<string, string> {
  const at = of.lastIndexOf("/") + 1, base = of.slice(0, at), map = new Map<string, string>();
  for (const m of marks(part(zip, `${base}_rels/${of.slice(at)}.rels`))) {
    if (m.name !== "Relationship" || !m.starts) continue;
    const target = attr(m.tag, "Target");
    map.set(attr(m.tag, "Id"), URL.canParse(target, `http://x/${base}`) ? decodeURIComponent(new URL(target, `http://x/${base}`).pathname.slice(1)) : "");
  }
  return map;
}

/** How something looks, and a second version of the same text for old programs. */
const NO_WORDS = new Set(["pPr", "rPr", "tblPr", "tcPr", "trPr", "sectPr", "bodyPr", "lstStyle", "Fallback"]);
/** Paragraphs and tables of Word and PowerPoint. They call them the same. */
function paragraphs(xml: string, out: Words): void {
  let skip = 0, cell = 0, reading = false;
  for (const m of marks(xml)) {
    if (out.full) return;
    if (!m.name) { if (reading && !skip) out.add(m.text); continue; }
    if (NO_WORDS.has(m.name)) { if (m.starts !== m.ends) skip = Math.max(0, skip + (m.starts ? 1 : -1)); continue; }
    if (skip) continue;
    if (m.name === "t") reading = m.starts && !m.ends;
    else if (m.name === "tab" && m.starts) out.add("\t");
    else if ((m.name === "br" || m.name === "cr") && m.starts) out.add(cell ? " " : "\n");
    else if (m.name === "p" && m.ends) out.add(cell ? " " : "\n");
    else if (m.name === "tc" && m.starts !== m.ends) { cell = Math.max(0, cell + (m.starts ? 1 : -1)); if (m.ends) out.add("\t"); }
    else if (m.name === "tr" && m.ends) out.add("\n");
  }
}

function slides(zip: Zip, out: Words): void {
  const main = "ppt/presentation.xml", where = links(zip, main);
  const list = [...marks(part(zip, main))].filter((m) => m.name === "sldId" && m.starts).map((m) => where.get(attr(m.tag, "r:id")) ?? "");
  for (const [i, name] of list.entries()) {
    if (out.full) return;
    out.add(`${i ? "\n" : ""}Slide ${i + 1}\n`);
    paragraphs(part(zip, name), out);
  }
}

const DAY = 86_400_000;
/** Excel keeps a date as the number of days since the end of 1899, and only the format says that it is one. */
type Kind = "date" | "part" | null;
function kindsOf(zip: Zip): Kind[] {
  const own = new Map<number, string>(), kinds: Kind[] = [];
  let inside = false;
  for (const m of marks(part(zip, "xl/styles.xml"))) {
    if (m.name === "numFmt" && m.starts) own.set(+attr(m.tag, "numFmtId"), attr(m.tag, "formatCode"));
    if (m.name === "cellXfs") inside = m.starts && !m.ends;
    if (m.name !== "xf" || !m.starts || !inside) continue;
    const id = +attr(m.tag, "numFmtId"), code = (own.get(id) ?? "").replace(/"[^"]*"|\\.|\[[^\]]*\]/g, "");
    kinds.push(id === 9 || id === 10 || code.includes("%") ? "part" : (id >= 14 && id <= 22) || (id >= 45 && id <= 47) || /[ymdh]/i.test(code) ? "date" : null);
  }
  return kinds;
}
function number(value: string, kind: Kind, from: number): string {
  const n = Number(value);
  if (!value || !Number.isFinite(n)) return value;
  if (kind === "part") return `${+(n * 100).toPrecision(12)}%`;
  if (kind !== "date" || n < 0 || n > 2_900_000) return String(+n.toPrecision(12));
  const [day, time] = new Date(from + Math.round(n * DAY / 1000) * 1000).toISOString().split("T") as [string, string];
  return n < 1 ? time.slice(0, 5) : n % 1 ? `${day} ${time.slice(0, 5)}` : day;
}
const MOST_COLUMNS = 100;
const columnOf = (ref: string): number => [...(/^[A-Z]+/.exec(ref)?.[0] ?? "")].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;

function tables(zip: Zip, out: Words): void {
  const main = "xl/workbook.xml", where = links(zip, main), kinds = kindsOf(zip);
  const shared: string[] = [];
  let text: string | null = null, reading = false, spoken = 0;
  for (const m of marks(part(zip, "xl/sharedStrings.xml"))) {
    if (!m.name) { if (text !== null && reading && !spoken) text += m.text; }
    else if (m.name === "si") { if (m.starts) text = ""; if (m.ends) { shared.push(text ?? ""); text = null; } }
    // How a Japanese word is spoken stands beside the word.
    else if (m.name === "rPh") { if (m.starts !== m.ends) spoken += m.starts ? 1 : -1; }
    else if (m.name === "t") reading = m.starts && !m.ends;
  }
  const book = [...marks(part(zip, main))];
  const from = Date.UTC(1899, 11, 30) + (book.some((m) => m.name === "workbookPr" && /^(1|true)$/.test(attr(m.tag, "date1904"))) ? 1462 * DAY : 0);
  const sheets = book.filter((m) => m.name === "sheet" && m.starts);
  // A sheet that the owner cannot see in Excel may surprise them here.
  for (const s of sheets.filter((m) => !/hidden/i.test(attr(m.tag, "state")))) {
    if (out.full) return;
    out.add(`${out.toString() ? "\n" : ""}Sheet: ${attr(s.tag, "name")}\n`);
    let row: string[] = [], at = 0, type = "", kind: Kind = null, value = "", inValue = false;
    for (const m of marks(part(zip, where.get(attr(s.tag, "r:id")) ?? ""))) {
      if (out.full) return;
      if (!m.name) { if (inValue) value += m.text; continue; }
      if (m.name === "row" && m.starts) row = [];
      if (m.name === "c" && m.starts) {
        const column = columnOf(attr(m.tag, "r"));
        at = column < 0 ? row.length : column;
        [type, kind, value] = [attr(m.tag, "t"), kinds[+attr(m.tag, "s")] ?? null, ""];
      }
      if (m.name === "v" || m.name === "t") inValue = m.starts && !m.ends;
      if (m.name === "c" && m.ends && value && at < MOST_COLUMNS) {
        while (row.length < at) row.push("");
        row[at] = (type === "s" ? shared[+value] ?? "" : type === "b" ? (value === "1" ? "TRUE" : "FALSE") : type === "" || type === "n" ? number(value, kind, from) : value).replace(/\s+/g, " ").trim();
      }
      if (m.name === "row" && m.ends && row.some(Boolean)) out.add(`${row.join("\t")}\n`);
    }
  }
}

/** Old files of Windows programs are often not in UTF-8. */
export function toText(b: Uint8Array): string {
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder("utf-16le").decode(b);
  if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder("utf-16be").decode(b);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(b);
  } catch {
    return new TextDecoder("windows-1252").decode(b);
  }
}
const inCharset = (b: Uint8Array, charset: string | undefined): string => {
  try { return charset && !/^(utf-?8|us-ascii)$/i.test(charset) ? new TextDecoder(charset).decode(b) : toText(b); } catch { return toText(b); }
};
const quoted = (text: string): Buffer => Buffer.from(text.replace(/=\r?\n/g, "").replace(/=([\da-f]{2})/gi, (_, h: string) => String.fromCharCode(parseInt(h, 16))), "latin1");
/** "=?utf-8?B?U291cA==?=" is how a letter writes a subject with other signs than those of English. */
const headerWords = (value: string): string => value.replace(/\?=\s+=\?/g, "?==?").replace(/=\?([^?\s]+)\?([bq])\?([^?]*)\?=/gi, (_, charset: string, how: string, text: string) =>
  inCharset(/b/i.test(how) ? Buffer.from(text, "base64") : quoted(text.replaceAll("_", " ")), charset));
/** One part of a saved e-mail. Parts can be packed inside each other. */
function letterPart(raw: string, depth: number, found: { html: string; plain: string }): Map<string, string> {
  const end = /\r?\n\r?\n/.exec(raw), head = raw.slice(0, end?.index ?? raw.length), body = end ? raw.slice(end.index + end[0].length) : "";
  const headers = new Map(head.replace(/\r?\n[ \t]+/g, " ").split(/\r?\n/).flatMap((l) => { const at = l.indexOf(":"); return at > 0 ? [[l.slice(0, at).trim().toLowerCase(), l.slice(at + 1).trim()] as const] : []; }));
  const type = headers.get("content-type") ?? "text/plain", option = (name: string) => new RegExp(`${name}\\s*=\\s*(?:"([^"]*)"|([^;\\s]+))`, "i").exec(type)?.slice(1).find((v) => v !== undefined);
  const border = option("boundary");
  if (/^multipart\//i.test(type) && border) {
    if (depth < 6) for (const p of body.split(`--${border}`).slice(1, 60)) if (!p.startsWith("--")) letterPart(p.replace(/^[ \t]*\r?\n/, ""), depth + 1, found);
    return headers;
  }
  const kind = /^text\/html/i.test(type) ? "html" : /^text\/plain/i.test(type) ? "plain" : null;
  if (!kind || found[kind] || /^attachment/i.test(headers.get("content-disposition") ?? "")) return headers;
  const how = headers.get("content-transfer-encoding") ?? "";
  found[kind] = inCharset(/base64/i.test(how) ? Buffer.from(body, "base64") : /quoted/i.test(how) ? quoted(body) : Buffer.from(body, "latin1"), option("charset"));
  return headers;
}
/** A saved e-mail, such as a newsletter. To whom it went is left out. */
function letter(b: Uint8Array): string {
  const found = { html: "", plain: "" };
  const headers = letterPart(Buffer.from(b.buffer, b.byteOffset, b.byteLength).toString("latin1"), 0, found);
  const text = found.html ? parsePage(found.html, "").text : found.plain;
  return [...["From", "Date", "Subject"].flatMap((h) => { const v = headers.get(h.toLowerCase()); return v ? [`${h}: ${headerWords(v)}`] : []; }), "", text].join("\n");
}
const starts = (b: Uint8Array, text: string): boolean => Buffer.from(b.subarray(0, text.length)).toString("latin1") === text;
const KNOWN = "The app reads PDF, Word (.docx), Excel (.xlsx), PowerPoint (.pptx), saved e-mails (.eml), CSV, web pages and text files.";

/** What a file says. A PDF has no text here: it goes to the AI as it is, and the AI reads it with its pictures and tables. */
export function readDocument(name: string, b: Uint8Array): { pdf: true } | { pdf: false; text: string; cut: boolean } {
  if (!b.length) throw new UserError("This file is empty.");
  if (Buffer.from(b.subarray(0, 1024)).includes("%PDF-")) {
    if (/\/Encrypt\s+\d+\s+\d+\s+R/.test(Buffer.from(b.buffer, b.byteOffset, b.byteLength).toString("latin1"))) throw new UserError("This PDF is protected, so an AI cannot open it. Save a copy without protection, for example by printing it to a PDF, and add that.");
    return { pdf: true };
  }
  if (starts(b, "\xd0\xcf\x11\xe0")) throw new UserError("This is an Office file with a password, or one from before 2007. Open it, and save it without a password as .docx, .xlsx or .pptx.");
  if (starts(b, "{\\rtf")) throw new UserError("The app cannot read RTF files. Save it as .docx, and add that.");
  const out = new Words();
  if (isZip(b)) {
    const zip = openZip(b);
    if (zip.has("word/document.xml")) paragraphs(part(zip, "word/document.xml"), out);
    else if (zip.has("xl/workbook.xml")) tables(zip, out);
    else if (zip.has("ppt/presentation.xml")) slides(zip, out);
    else throw new UserError(`This is a packed file of another kind. ${KNOWN}`);
  } else {
    const text = /\.eml$/i.test(name) ? letter(b) : toText(b);
    // In a text, there are no signs that nobody can type.
    const strange = text.slice(0, 20_000).match(/[\u0000-\u0008\u000e-\u001a\u001c-\u001f\ufffd]/g)?.length ?? 0;
    if (strange > 4) throw new UserError(`The app cannot read this kind of file. ${KNOWN}`);
    if (/\.x?html?$/i.test(name)) {
      const page = parsePage(text, "");
      out.add([page.title, page.text].filter(Boolean).join("\n"));
    } else out.add(text);
  }
  const text = out.toString().replace(/\r\n?/g, "\n").replace(/[^\S\n]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  if (!text) throw new UserError("There is no text in this file. If it shows a scan or a photo, add it as a picture or as a PDF.");
  return { pdf: false, text: text.slice(0, MOST_LETTERS), cut: text.length > MOST_LETTERS };
}
