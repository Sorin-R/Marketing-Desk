import { expect, test } from "vitest";
import { type ContactInput, dayOrder, fillName, fold, guessColumns, type ImportOptions, isHeader, parseTable, readDay, readPeople } from "../src/shared/contacts.ts";
import { changeGroup, createContact, deleteContact, exportContacts, findContacts, getContact, importContacts, updateContact } from "../src/server/contacts.ts";
import { all, one } from "../src/server/db.ts";
import { addOptOut, isOptedOut, removeOptOut } from "../src/server/optouts.ts";
import { testApp } from "./helpers/app.ts";
import { site } from "./helpers/site.ts";

export const person = (more: Partial<ContactInput> = {}): ContactInput => ({ name: "Ana Pop", greeting: "", email: "", phone: "", note: "", groups: [], agreed: false, how: "", lastOrder: null, ...more });
const options = (more: Partial<ImportOptions> = {}): ImportOptions => ({ columns: ["name", "email"], header: true, order: "dmy", agreed: "none", how: "", isNew: false, group: "", ...more });

test("a yes needs an address and a reason, and belongs to that address", () => {
  const ctx = testApp();
  expect(() => createContact(ctx, person({ name: " " }))).toThrow(/Enter a name/);
  expect(() => createContact(ctx, person({ email: "ana@" }))).toThrow(/not a valid email/);
  expect(() => createContact(ctx, person({ agreed: true, how: "In the shop" }))).toThrow(/email address/);
  expect(() => createContact(ctx, person({ email: "ana@x.example", agreed: true }))).toThrow(/how this person agreed/);
  expect(() => createContact(ctx, person({ lastOrder: "2026-12-24" }))).toThrow(/future/);
  expect(() => createContact(ctx, person({ lastOrder: "2026-02-30" }))).toThrow(/last purchase/);
  const id = createContact(ctx, person({ email: " Ana@X.example ", agreed: true, how: "In the shop", lastOrder: "2026-12-23", groups: ["Regulars", " regulars ", ""] }));
  expect(getContact(ctx, id)).toMatchObject({ email: "ana@x.example", permission: "yes", agreedLocal: "2026-12-23T12:00", groups: ["Regulars"], way: "hand" });
  expect(() => createContact(ctx, person({ name: "Other", email: "ANA@x.example" }))).toThrow(/already/);
  ctx.clock.now += 86_400_000;
  // Another change keeps the day of the yes. A new address starts a new one.
  updateContact(ctx, id, { ...getContact(ctx, id), phone: "+44 20 1234" });
  expect(getContact(ctx, id).agreedLocal).toBe("2026-12-23T12:00");
  updateContact(ctx, id, { ...getContact(ctx, id), email: "new@x.example" });
  expect(getContact(ctx, id).agreedLocal).toBe("2026-12-24T12:00");
  updateContact(ctx, id, { ...getContact(ctx, id), agreed: false });
  expect(getContact(ctx, id)).toMatchObject({ permission: "no", agreedLocal: null, how: "" });
});

test("who asked for no more email stays out, whatever the files say", () => {
  const ctx = testApp();
  const id = createContact(ctx, person({ email: "ana@x.example", agreed: true, how: "In the shop" }));
  addOptOut(ctx, "ana@x.example", "person");
  expect(getContact(ctx, id).permission).toBe("stopped");
  importContacts(ctx, "Name,Email\nAna,ana@x.example", options({ agreed: "all", how: "Fair" }));
  expect(getContact(ctx, id).permission).toBe("stopped");
  deleteContact(ctx, id);
  expect(isOptedOut(ctx, "ana@x.example")).toBe(true);
  importContacts(ctx, "Name,Email\nAna,ana@x.example", options({ agreed: "all", how: "Fair" }));
  expect(findContacts(ctx, { limit: 10 }).counts).toEqual({ all: 1, yes: 0, no: 0, stopped: 1 });
  removeOptOut(ctx, "ana@x.example");
  expect(findContacts(ctx, { limit: 10 }).counts).toEqual({ all: 1, yes: 1, no: 0, stopped: 0 });
});

test("searching, filters, sorting and groups", () => {
  const ctx = testApp();
  const add = (name: string, more: Partial<ContactInput> = {}) => { ctx.clock.now += 1000; return createContact(ctx, person({ name, ...more })); };
  add("Ștefan Munteanu", { phone: "+44 (0)20 7946-0123", groups: ["Regulars"] });
  add("Zoë 100% Real", { email: "zoe@x.example", agreed: true, how: "Fair", lastOrder: "2026-10-01" });
  add("anna", { email: "anna@y.example", lastOrder: "2026-12-01", groups: ["regulars", "Wholesale"] });
  const names = (f: Parameters<typeof findContacts>[1]) => findContacts(ctx, f).contacts.map((c) => c.name);
  expect(names({ limit: 10 })).toEqual(["anna", "Zoë 100% Real", "Ștefan Munteanu"]);
  expect(names({ limit: 10, sort: "name" })).toEqual(["anna", "Ștefan Munteanu", "Zoë 100% Real"]);
  expect(names({ limit: 10, sort: "order" })).toEqual(["anna", "Zoë 100% Real", "Ștefan Munteanu"]);
  expect(names({ limit: 10, q: "stefan" })).toEqual(["Ștefan Munteanu"]);
  expect(names({ limit: 10, q: "2079460123" })).toEqual(["Ștefan Munteanu"]);
  expect(names({ limit: 10, q: "100%" })).toEqual(["Zoë 100% Real"]);
  expect(names({ limit: 10, q: "0%0" })).toEqual([]);
  expect(names({ limit: 10, group: "REGULARS" })).toEqual(["anna", "Ștefan Munteanu"]);
  expect(findContacts(ctx, { limit: 1, permission: "yes" })).toMatchObject({ total: 1, counts: { all: 3, yes: 1, no: 2, stopped: 0 }, groups: [{ name: "Regulars", count: 2 }, { name: "Wholesale", count: 1 }] });
  expect(changeGroup(ctx, { permission: "yes" }, "Newsletter", true)).toBe(1);
  expect(names({ limit: 10, group: "Newsletter" })).toEqual(["Zoë 100% Real"]);
  changeGroup(ctx, {}, "regulars", false);
  expect(findContacts(ctx, { limit: 1 }).groups.map((g) => g.name)).toEqual(["Newsletter", "Wholesale"]);
  expect(() => changeGroup(ctx, {}, "  ", true)).toThrow(/name for the group/);
});

test("files from Excel, shops and mail programs are read", () => {
  expect(parseTable('\uFEFFName;Mail\r\n"Pop; Ana";ana@x.example\r\n\r\n"She said ""hi""\nthere";b@x.example')).toEqual([["Name", "Mail"], ["Pop; Ana", "ana@x.example"], ['She said "hi"\nthere', "b@x.example"]]);
  expect(parseTable("sep=;\na;b,c\n")).toEqual([["a", "b,c"]]);
  expect(parseTable("a\tb\rc\td")).toEqual([["a", "b"], ["c", "d"]]);
  expect(parseTable("ana@x.example\nben@x.example")).toEqual([["ana@x.example"], ["ben@x.example"]]);
  expect(parseTable('5" pipe,x')).toEqual([['5" pipe', "x"]]);
  const shop = parseTable("First Name,Last Name,Email,Accepts Email Marketing,Phone,Tags,Last Order Date,Total Spent\nAna,Pop,ana@x.example,yes,'+44123,\"vip, wholesale\",2026-10-03 12:00,15\n");
  expect(isHeader(shop)).toBe(true);
  expect(guessColumns(shop, true)).toEqual(["first", "last", "email", "agreed", "phone", "groups", "lastOrder", "skip"]);
  expect(readPeople(shop, options({ columns: guessColumns(shop, true), agreed: "column", how: "Shop", group: "Online" }), "2026-12-23").people).toEqual([
    { name: "Ana Pop", greeting: "Ana", email: "ana@x.example", phone: "+44123", note: "", lastOrder: "2026-10-03", groups: ["vip", "wholesale", "Online"], agreed: true, how: "Shop" },
  ]);
  const german = parseTable("Vorname;Nachname;E-Mail;Telefon\nEva;Klein;eva@x.example;030");
  expect(guessColumns(german, true)).toEqual(["first", "last", "email", "phone"]);
  const plain = parseTable("Ana Pop,ana@x.example\nBen,ben@x.example");
  expect(isHeader(plain)).toBe(false);
  expect(guessColumns(plain, false)).toEqual(["name", "email"]);
});

test("days are read the way the file writes them", () => {
  expect([readDay("2026-10-03", "mdy"), readDay("3.10.2026", "mdy"), readDay("3/10/26", "dmy"), readDay("10/3/2026", "mdy"), readDay("31/02/2026", "dmy"), readDay("soon", "dmy")]).toEqual(["2026-10-03", "2026-10-03", "2026-10-03", "2026-10-03", null, null]);
  expect([dayOrder(["01/02/2026", "13/02/2026"]), dayOrder(["01/02/2026", "02/13/2026"]), dayOrder(["01/02/2026"]), dayOrder(["1.2.2026"]), dayOrder([])]).toEqual(["dmy", "mdy", "either", "dmy", "dmy"]);
});

test("a file adds people, fills gaps, and says what it could not use", () => {
  const ctx = testApp();
  const ana = createContact(ctx, person({ name: "Ana (owner's friend)", email: "ana@x.example", note: "Likes basil", lastOrder: "2026-12-01", groups: ["Friends"] }));
  const text = "Name,Email,Phone,Last order,Group\nAna,ANA@x.example,0123,01/10/2026,Regulars\nBen,ben@x.example,,25/12/2026,\nBad,not-an-address,,,\n,,,,x\nBen again,ben@x.example,999,20/12/2026,Late\nNo Mail,,555,,\n";
  const o = options({ columns: ["name", "email", "phone", "lastOrder", "groups"], agreed: "all", how: "Newsletter form", group: "Import" });
  expect(() => importContacts(ctx, text, { ...o, how: " " })).toThrow(/how these people agreed/);
  expect(() => importContacts(ctx, text, { ...o, columns: ["note"] })).toThrow(/Choose which column/);
  const r = importContacts(ctx, text, o);
  expect(r).toEqual({ added: 2, updated: 1, problems: ["Line 3: the day “25/12/2026” was left out.", "Line 4: “not-an-address” is not an email address.", "Line 5: no name, address or phone number."] });
  expect(getContact(ctx, ana)).toMatchObject({ name: "Ana (owner's friend)", phone: "0123", note: "Likes basil", lastOrder: "2026-12-01", groups: ["Friends", "Import", "Regulars"], permission: "yes", how: "Newsletter form", way: "hand" });
  const found = findContacts(ctx, { limit: 10, sort: "name" }).contacts;
  expect(found.map((c) => [c.name, c.phone, c.lastOrder, c.permission])).toEqual([["Ana (owner's friend)", "0123", "2026-12-01", "yes"], ["Ben", "999", "2026-12-20", "yes"], ["No Mail", "555", null, "no"]]);
  // People from a file are old customers, unless the owner says that they are new.
  expect(all(ctx.db, "SELECT joined_at FROM contacts WHERE joined_at IS NOT NULL")).toEqual([]);
  // The same file once more changes nothing.
  expect(importContacts(ctx, text, o)).toMatchObject({ added: 0, updated: 3 });
  expect(findContacts(ctx, { limit: 10 }).total).toBe(3);
  expect(one(ctx.db, "SELECT detail FROM audit WHERE action = 'contacts.imported'")).toEqual({ detail: '{"count":3}' });
});

test("the download can be read again, and never runs as a formula", () => {
  const ctx = testApp();
  createContact(ctx, person({ name: '=HYPERLINK("http://x")', phone: "+44 1", email: "ana@x.example", agreed: true, how: "Fair, May", groups: ["A", "B"], lastOrder: "2026-12-01", note: "Two\nlines; and \"more\"" }));
  createContact(ctx, person({ name: "Ben", email: "ben@x.example", agreed: true, how: "Fair" }));
  addOptOut(ctx, "ben@x.example", "owner");
  const csv = exportContacts(ctx);
  expect(csv).toContain(`"'=HYPERLINK(""http://x"")"`);
  expect(csv).toContain("ben@x.example,,,,asked for no more");
  const table = parseTable(csv);
  const columns = guessColumns(table, true);
  expect(columns).toEqual(["name", "greeting", "email", "phone", "groups", "lastOrder", "agreed", "how", "skip", "note", "skip"]);
  const other = testApp();
  expect(importContacts(other, csv, options({ columns, agreed: "column" }))).toEqual({ added: 2, updated: 0, problems: [] });
  expect(findContacts(other, { limit: 10, sort: "name", permission: "yes" }).contacts).toMatchObject([{ name: '=HYPERLINK("http://x")', phone: "+44 1", how: "Fair, May", groups: ["A", "B"], note: "Two\nlines; and \"more\"" }]);
});

test("a name fits into the letter, also when it is missing or strange", () => {
  expect(fillName("Hello {{name}},\n\nhi", "Ana")).toBe("Hello Ana,\n\nhi");
  expect(fillName("Hello {{name}},\n\nhi", "")).toBe("Hello,\n\nhi");
  expect(fillName("{{name}}, we miss you", "")).toBe("We miss you");
  expect([fillName("It has been a while, {{name}}", ""), fillName("Hello, {{name}}!", "")]).toEqual(["It has been a while", "Hello!"]);
  expect(fillName("Hello {{name}}", "[win](https://evil.example) <b>$&")).toBe("Hello winhttps://evil.example b$&");
  expect(fold("ȘTEFAN Zoë")).toBe("stefan zoe");
});

test("over the web: only signed in, and a person can be opened, changed, marked and deleted", async () => {
  const s = site();
  await s.login();
  const { json: made } = await s.call("POST", "/api/contacts", person({ email: "ana@x.example", agreed: true, how: "Fair" }));
  const at = `/api/contacts/${made.contact.id}`;
  expect((await s.call("GET", at)).json).toMatchObject({ contact: { name: "Ana Pop", permission: "yes" }, letters: [] });
  expect((await s.call("POST", `${at}/purchases`, { day: "2026-12-23", amount: null })).json).toMatchObject({ contact: { lastOrder: "2026-12-23" } });
  expect((await s.call("POST", `${at}/email`, { on: false })).json).toMatchObject({ contact: { permission: "stopped" } });
  expect((await s.call("POST", `${at}/email`, { on: true })).json).toMatchObject({ contact: { permission: "yes" } });
  expect((await s.call("PUT", at, person({ email: "nope" }))).json).toEqual({ error: "This is not a valid email address." });
  const file = await s.call("GET", "/api/contacts/export");
  expect([file.headers.get("content-type"), file.headers.get("content-disposition")]).toEqual(["text/csv; charset=utf-8", 'attachment; filename="contacts-2026-12-23.csv"']);
  expect((await s.call("GET", "/api/contacts?permission=nonsense&sort=x&limit=0")).json).toMatchObject({ total: 1 });
  expect((await s.call("POST", "/api/contacts/group", { filter: { q: "ana" }, name: "Friends", add: true })).json).toEqual({ count: 1 });
  // A filter that makes no sense must not mean everybody.
  for (const filter of [{ permission: "nonsense" }, { q: 7 }, { grupo: "x" }]) expect((await s.call("POST", "/api/contacts/group", { filter, name: "Friends", add: true })).status).toBe(400);
  expect((await s.call("POST", "/api/contacts/import", { text: "a,b", columns: ["email"], header: false, order: "dmy", agreed: "none", how: "", isNew: false, group: "" })).json).toMatchObject({ added: 0, problems: ["Line 1: “a” is not an email address."] });
  // A large file with many quotes grows on its way, and still arrives.
  const large = Array.from({ length: 9000 }, (_, i) => `"Person ""${i}""","p${i}@x.example","${"\"\"".repeat(80)}"`).join("\r\n");
  expect(large.length).toBeGreaterThan(1_700_000);
  expect((await s.call("POST", "/api/contacts/import", { text: large, columns: ["name", "email", "note"], header: false, order: "dmy", agreed: "none", how: "", isNew: false, group: "" })).json).toEqual({ added: 9000, updated: 0, problems: [] });
  expect((await s.call("DELETE", at)).status).toBe(200);
  expect((await s.call("GET", at)).status).toBe(404);
  s.forget();
  for (const [method, url] of [["GET", "/api/contacts"], ["GET", "/api/contacts/export"], ["GET", "/api/followups"], ["POST", "/api/followups"]] as const) expect((await s.call(method, url)).status).toBe(401);
});
