import { expect, test } from "vitest";
import { MOST_LETTERS, readDocument } from "../src/server/documents.ts";
import { workbook, zip } from "../src/server/sheets.ts";
import { readSkillFile } from "../src/server/skills.ts";

const text = (name: string, bytes: Uint8Array | string) => { const d = readDocument(name, Buffer.from(bytes)); return d.pdf ? "(PDF)" : d.text; };
const W = `xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"`;
const word = (body: string) => zip([["[Content_Types].xml", "<Types/>"], ["word/document.xml", `<?xml version="1.0"?><w:document ${W}><w:body>${body}</w:body></w:document>`]]);
const p = (...runs: string[]) => `<w:p><w:pPr><w:pStyle w:val="Title"/></w:pPr>${runs.map((r) => `<w:r><w:rPr><w:b/></w:rPr><w:t xml:space="preserve">${r}</w:t></w:r>`).join("")}</w:p>`;

test("Word: paragraphs, tables, line breaks and signs, without deleted words", () => {
  const doc = word([
    p("Winter ", "menu"), `<w:p><w:r><w:t>Soup &amp; bread</w:t><w:br/><w:t>6&#8364;</w:t><w:tab/><w:t>&lt;hot&gt;</w:t></w:r></w:p>`,
    `<w:p><w:del><w:r><w:delText>Old price 4</w:delText></w:r></w:del><w:ins><w:r><w:t>New price 5</w:t></w:r></w:ins></w:p>`,
    `<w:tbl><w:tblPr/><w:tr><w:tc>${p("Tomato")}</w:tc><w:tc>${p("5 €")}</w:tc></w:tr><w:tr><w:tc>${p("Lentil")}</w:tc><w:tc>${p("6 €")}</w:tc></w:tr></w:tbl>`,
  ].join(""));
  expect(text("menu.docx", doc)).toBe("Winter menu\nSoup & bread\n6€\t<hot>\nNew price 5\nTomato\t5 €\nLentil\t6 €".replaceAll("Tomato\t", "Tomato \t").replaceAll("Lentil\t", "Lentil \t"));
});

test("Excel: every visible sheet, with dates, percent and links as people see them", () => {
  const made = workbook([{ name: "Prices", head: ["Soup", "Price", "From"], rows: [["Tomato", 5.5, { day: "2026-12-24" }], ["Lentil & co", 6, null]] }, { name: "Second", head: ["A"], rows: [["x"]] }]);
  const read = text("prices.xlsx", made);
  expect(read).toContain("Sheet: Prices\nSoup\tPrice\tFrom\nTomato\t5.5\t2026-12-24\nLentil & co\t6");
  expect(read).toContain("Sheet: Second\nA\nx");
  // As Excel itself writes it: shared words, an empty cell between two others, and a hidden sheet.
  const excel = zip([
    ["xl/workbook.xml", `<workbook><sheets><sheet name="Offer" sheetId="1" r:id="rId1"/><sheet name="Secret" sheetId="2" state="hidden" r:id="rId2"/></sheets></workbook>`],
    ["xl/_rels/workbook.xml.rels", `<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Target="/xl/worksheets/sheet2.xml"/></Relationships>`],
    ["xl/sharedStrings.xml", `<sst><si><t>Soup</t></si><si><r><t>Less </t></r><r><t>today</t></r></si></sst>`],
    ["xl/styles.xml", `<styleSheet><numFmts><numFmt numFmtId="164" formatCode="dd/mm/yyyy"/></numFmts><cellStyleXfs><xf numFmtId="0"/></cellStyleXfs><cellXfs><xf numFmtId="0"/><xf numFmtId="9"/><xf numFmtId="164"/><xf numFmtId="20"/></cellXfs></styleSheet>`],
    ["xl/worksheets/sheet1.xml", `<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="s"><v>1</v></c></row><row r="2"><c r="A2" s="1"><v>0.2</v></c><c r="B2" s="2"><v>46380</v></c><c r="C2" s="3"><v>0.5</v></c><c r="D2" t="b"><v>1</v></c><c r="E2"><f>1+1</f><v>2</v></c></row></sheetData></worksheet>`],
    ["xl/worksheets/sheet2.xml", `<worksheet><sheetData><row><c t="inlineStr"><is><t>what we pay</t></is></c></row></sheetData></worksheet>`],
  ]);
  expect(text("offer.xlsx", excel)).toBe("Sheet: Offer\nSoup\t\tLess today\n20%\t2026-12-24\t12:00\tTRUE\t2");
});

test("PowerPoint: the slides in the order in which they are shown", () => {
  const slide = (t: string) => `<p:sld><p:txBody><a:bodyPr/><a:p><a:r><a:t>${t}</a:t></a:r></a:p></p:txBody></p:sld>`;
  const show = zip([
    ["ppt/presentation.xml", `<p:presentation><p:sldIdLst><p:sldId id="256" r:id="rId3"/><p:sldId id="257" r:id="rId2"/></p:sldIdLst></p:presentation>`],
    ["ppt/_rels/presentation.xml.rels", `<Relationships><Relationship Id="rId2" Target="slides/slide1.xml"/><Relationship Id="rId3" Target="slides/slide2.xml"/></Relationships>`],
    ["ppt/slides/slide1.xml", slide("Second")], ["ppt/slides/slide2.xml", slide("First")],
  ]);
  expect(text("show.pptx", show)).toBe("Slide 1\nFirst\n\nSlide 2\nSecond");
});

test("text files, web pages and old alphabets", () => {
  expect(text("a.csv", "name;price\r\nSoup;5\r\n")).toBe("name;price\nSoup;5");
  expect(text("a.txt", Buffer.from("Caf\xe9 \x80", "latin1"))).toBe("Café €");
  expect(text("a.txt", Buffer.from("\ufeffSoup", "utf16le"))).toBe("Soup");
  const page = text("page.html", "<title>Shop</title><script>steal()</script><p>Open <b>today</b></p>");
  expect(page).toContain("Shop");
  expect(page).toContain("Open today");
  expect(page).not.toContain("steal");
});

test("what cannot be read says why, and nothing breaks the app", () => {
  const no = (name: string, bytes: Uint8Array | string, why: RegExp) => expect(() => readDocument(name, Buffer.from(bytes)), name).toThrow(why);
  expect(readDocument("a.pdf", Buffer.from("%PDF-1.7\n..."))).toEqual({ pdf: true });
  no("locked.pdf", "%PDF-1.7\ntrailer << /Encrypt 5 0 R >>", /protected/);
  no("old.doc", Buffer.from("d0cf11e0a1b11ae1", "hex"), /before 2007/);
  no("a.rtf", "{\\rtf1 hello}", /\.docx/);
  no("a.bin", Buffer.from([1, 2, 3, 4, 5, 6, 0, 0, 0]), /cannot read this kind/);
  no("empty.txt", "", /empty/);
  no("blank.txt", "  \n ", /no text/);
  no("things.zip", zip([["a.txt", "hello"]]), /packed file of another kind/);
  const good = word(p("Hello"));
  no("half.docx", good.subarray(0, good.length - 30), /damaged/);
  // A place in the list that points outside the file.
  const bent = Buffer.from(good);
  bent.writeUInt32LE(0xfffffff0, bent.length - 6);
  no("bent.docx", bent, /damaged/);
  // Locked with a password: one bit in the list says so.
  const locked = Buffer.from(good);
  for (let at = locked.indexOf("PK\x01\x02", 0, "latin1"); at >= 0; at = locked.indexOf("PK\x01\x02", at + 1, "latin1")) locked[at + 8]! |= 1;
  no("locked.docx", locked, /password/);
});

test("a small file cannot fill the memory, and a very long one is cut", () => {
  const bomb = zip([["word/document.xml", "a".repeat(61_000_000)]]);
  expect(bomb.length).toBeLessThan(200_000);
  expect(() => readDocument("bomb.docx", bomb)).toThrow(/too large/);
  const long = readDocument("long.txt", Buffer.from("word ".repeat(100_000)));
  expect(long).toMatchObject({ pdf: false, cut: true });
  expect(!long.pdf && long.text.length).toBe(MOST_LETTERS);
  // Badly made files must not take long either.
  const before = performance.now();
  readDocument("a.docx", word("<w:t>".repeat(200_000) + "x"));
  try { readDocument("b.docx", word("<".repeat(500_000))); } catch { /* no text in it */ }
  expect(performance.now() - before).toBeLessThan(4000);
});

test("a skill from a file: plain text, SKILL.md and a packed folder, whose programs stay out", () => {
  expect(readSkillFile("weekly-offer.md", Buffer.from("Write one short post."))).toEqual({ name: "Weekly offer", about: "", text: "Write one short post.", left: [] });
  expect(readSkillFile("x.md", Buffer.from("# Our tone\nFriendly."))).toMatchObject({ name: "Our tone", text: "# Our tone\nFriendly." });
  const md = "---\r\nname: weekly-offer\r\ndescription: >\r\n  Use it for the offer: every week,\r\n  on Mondays.\r\nallowed-tools: Bash\r\n---\r\n\r\nSteps\r\n1. Ask.";
  expect(readSkillFile("SKILL.md", Buffer.from(md))).toEqual({ name: "Weekly offer", about: "Use it for the offer: every week, on Mondays.", text: "Steps\n1. Ask.", left: [] });
  expect(readSkillFile("q.md", Buffer.from("---\nname: \"Say \\\"hi\\\"\"\ndescription: 'It''s short'\n---\nHi"))).toMatchObject({ name: 'Say "hi"', about: "It's short" });
  const folder = zip([["offer/", ""], ["offer/scripts/run.py", "import os"], ["offer/SKILL.md", md], ["offer/other/SKILL.md", "no"], ["__MACOSX/x", ""]]);
  expect(readSkillFile("offer.skill", folder)).toMatchObject({ name: "Weekly offer", text: "Steps\n1. Ask.", left: ["scripts/run.py", "other/SKILL.md"] });
  expect(() => readSkillFile("a.zip", zip([["readme.txt", "x"]]))).toThrow(/SKILL\.md/);
  expect(() => readSkillFile("a.md", Buffer.from("---\nname: x\n---\n"))).toThrow(/empty/);
  expect(() => readSkillFile("a.md", Buffer.from("a\u0000b"))).toThrow(/not a skill/);
  expect(() => readSkillFile("a.md", Buffer.from("x".repeat(30_001)))).toThrow(/30,000/);
});
