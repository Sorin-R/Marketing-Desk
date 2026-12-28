/** Tables as files: a workbook for Excel, LibreOffice and Google Sheets, and CSV for other programs. */
import { crc32, deflateRawSync } from "node:zlib";

/** `day` is "2026-12-24", `time` is "2026-12-24T09:30". Both become real dates in the workbook, so they can be sorted. */
export type Cell = string | number | null | { day: string } | { time: string } | { link: string };
export interface Sheet { name: string; head: string[]; rows: Cell[][] }

const HEAD = 1, DAY = 2, TIME = 3, COUNT = 4, PART = 5;
const STYLES = `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="3"><numFmt numFmtId="164" formatCode="yyyy\\-mm\\-dd"/><numFmt numFmtId="165" formatCode="yyyy\\-mm\\-dd\\ hh:mm"/><numFmt numFmtId="166" formatCode="#,##0.0"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="6"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>${[164, 165, 3, 166].map((id) => `<xf numFmtId="${id}" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>`).join("")}</cellXfs></styleSheet>`;

/** Without the few signs that no XML file may contain. */
const xml = (s: string) => s.toWellFormed().replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
/** Excel counts the days since 30 December 1899. */
const serial = (local: string) => (Date.parse(`${local}Z`) - Date.UTC(1899, 11, 30)) / 86_400_000;
const column = (n: number): string => (n < 26 ? "" : column(Math.floor(n / 26) - 1)) + String.fromCharCode(65 + (n % 26));
const words = (c: Cell): string => (c === null ? "" : typeof c === "object" ? ("day" in c ? c.day : "time" in c ? c.time.replace("T", " ") : c.link) : String(typeof c === "number" ? +c.toFixed(2) : c));

function cell(c: Cell, at: string, style = 0): string {
  if (c === null || c === "") return "";
  const number = (value: number, s: number) => `<c r="${at}" s="${s}"><v>${value}</v></c>`;
  if (typeof c === "number") return Number.isFinite(c) ? number(+c.toFixed(4), Number.isInteger(c) ? COUNT : PART) : "";
  if (typeof c === "object" && "day" in c) return number(serial(`${c.day}T00:00`), DAY);
  if (typeof c === "object" && "time" in c) return number(serial(c.time), TIME);
  // Text is marked as text, so nothing that somebody wrote in a post can become a formula.
  return `<c r="${at}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${xml(words(c).slice(0, 32_000))}</t></is></c>`;
}

function sheetXml({ head, rows }: Sheet): string {
  const line = (cells: Cell[], n: number, style?: number) => `<row r="${n}">${cells.map((c, i) => cell(c, `${column(i)}${n}`, style)).join("")}</row>`;
  const widths = head.map((h, i) => Math.min(60, Math.max(9, h.length, ...rows.slice(0, 300).map((r) => words(r[i] ?? null).length)) + 2));
  return `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join("")}</cols><sheetData>${line(head, 1, HEAD)}${rows.map((r, i) => line(r, i + 2)).join("")}</sheetData></worksheet>`;
}

/** A zip file, which is what a workbook is inside. */
export function zip(files: [string, string][]): Buffer {
  const parts: Buffer[] = [], list: Buffer[] = [];
  let at = 0;
  for (const [name, text] of files) {
    const path = Buffer.from(name), whole = Buffer.from(text), small = deflateRawSync(whole);
    const about = Buffer.alloc(26);
    // Version 2.0, names in UTF-8, compressed, 1 January 1980: the time says nothing here.
    about.writeUInt16LE(20, 0); about.writeUInt16LE(0x800, 2); about.writeUInt16LE(8, 4); about.writeUInt16LE(0x21, 8);
    about.writeUInt32LE(crc32(whole), 10); about.writeUInt32LE(small.length, 14); about.writeUInt32LE(whole.length, 18); about.writeUInt16LE(path.length, 22);
    parts.push(Buffer.from("PK\x03\x04"), about, path, small);
    const place = Buffer.alloc(14);
    place.writeUInt32LE(at, 10);
    list.push(Buffer.from("PK\x01\x02"), Buffer.from([20, 0]), about, place, path);
    at += 30 + path.length + small.length;
  }
  const index = Buffer.concat(list), end = Buffer.alloc(18);
  end.writeUInt16LE(files.length, 4); end.writeUInt16LE(files.length, 6); end.writeUInt32LE(index.length, 8); end.writeUInt32LE(at, 12);
  return Buffer.concat([...parts, index, Buffer.from("PK\x05\x06"), end]);
}

/** Excel refuses longer names, these signs, and two sheets with one name. */
function sheetNames(sheets: Sheet[]): string[] {
  const used = new Set<string>();
  return sheets.map(({ name }) => {
    const clean = name.replace(/[[\]:*?/\\]/g, " ").trim().slice(0, 28) || "Sheet";
    let own = clean;
    for (let n = 2; used.has(own.toLowerCase()); n++) own = `${clean.slice(0, 26)} ${n}`;
    used.add(own.toLowerCase());
    return own;
  });
}

export function workbook(sheets: Sheet[]): Buffer {
  const top = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n', office = "http://schemas.openxmlformats.org/officeDocument/2006/relationships", pack = "http://schemas.openxmlformats.org/package/2006";
  const main = "application/vnd.openxmlformats-officedocument.spreadsheetml";
  const names = sheetNames(sheets);
  return zip([
    ["[Content_Types].xml", `${top}<Types xmlns="${pack}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${main}.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="${main}.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="${main}.worksheet+xml"/>`).join("")}</Types>`],
    ["_rels/.rels", `${top}<Relationships xmlns="${pack}/relationships"><Relationship Id="rId1" Type="${office}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ["xl/workbook.xml", `${top}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${office}"><sheets>${names.map((n, i) => `<sheet name="${xml(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`],
    ["xl/_rels/workbook.xml.rels", `${top}<Relationships xmlns="${pack}/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${office}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}<Relationship Id="rId${sheets.length + 1}" Type="${office}/styles" Target="styles.xml"/></Relationships>`],
    ["xl/styles.xml", top + STYLES],
    ...sheets.map((s, i): [string, string] => [`xl/worksheets/sheet${i + 1}.xml`, top + sheetXml(s)]),
  ]);
}

/** One table. A text that a spreadsheet would take for a formula gets a ' in front, as Excel itself writes it. */
export function csv({ head, rows }: Sheet): string {
  const field = (c: Cell) => {
    const text = words(c);
    const safe = typeof c === "string" && /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
    return /[",\r\n;]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
  };
  return `\ufeff${[head, ...rows].map((r) => r.map(field).join(",")).join("\r\n")}\r\n`;
}
