import { crc32, inflateRawSync } from "node:zlib";
import { expect, test } from "vitest";
import { createContact, addPurchase } from "../src/server/contacts.ts";
import type { Ctx } from "../src/server/context.ts";
import { run } from "../src/server/db.ts";
import { customersReport, metricsReport } from "../src/server/report.ts";
import { metricsView } from "../src/server/results.ts";
import { csv, workbook } from "../src/server/sheets.ts";
import { testApp } from "./helpers/app.ts";
import { site } from "./helpers/site.ts";

const HOUR = 3_600_000, DAY = 24 * HOUR;
const account = (ctx: Ctx, network: string, label: string) => run(ctx.db, "INSERT INTO accounts (network, label, credentials, meta, created_at) VALUES (?, ?, ?, '{}', 0)", network, label, ctx.vault.encrypt("{}")).id as number;
function online(ctx: Ctx, network: string, id: number, ago: number, numbers: object | null, text = "Hello") {
  const at = ctx.now() - ago, post = run(ctx.db, "INSERT INTO posts (text, media, status, scheduled_at, created_at, updated_at) VALUES (?, '[]', 'finished', ?, ?, ?)", text, at, at, at).id;
  const target = run(ctx.db, "INSERT INTO post_targets (post_id, network, account_id, assisted, status, remote_id, remote_url, sent_at) VALUES (?, ?, ?, 0, 'sent', ?, 'https://social.example/p?a=1&b=2', ?)", post, network, id, `r${post}${network}`, at).id;
  if (numbers) run(ctx.db, "INSERT INTO results (target_id, numbers, read_at, next_at) VALUES (?, ?, ?, ?)", target, JSON.stringify(numbers), at, at);
}
const followers = (ctx: Ctx, id: number, day: string, n: number) => run(ctx.db, "INSERT INTO account_numbers (account_id, day, numbers, read_at) VALUES (?, ?, ?, ?)", id, day, JSON.stringify({ now: { followers: n }, recent: { views: 900 } }), Date.parse(`${day}T08:00:00Z`));

/** Opens a workbook as Excel does: finds the files, checks them, and reads the cells. */
function open(file: Buffer) {
  const files = new Map<string, string>();
  for (let at = 0; file.readUInt32LE(at) === 0x04034b50;) {
    const [crc, packed, size, name, extra] = [file.readUInt32LE(at + 14), file.readUInt32LE(at + 18), file.readUInt32LE(at + 22), file.readUInt16LE(at + 26), file.readUInt16LE(at + 28)];
    const from = at + 30 + name + extra, body = inflateRawSync(file.subarray(from, from + packed));
    expect([body.length, crc32(body)]).toEqual([size, crc]);
    files.set(file.subarray(at + 30, at + 30 + name).toString(), body.toString());
    at = from + packed;
  }
  const plain = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
  const names = [...files.get("xl/workbook.xml")!.matchAll(/<sheet name="([^"]*)"/g)].map((m) => plain(m[1]!));
  const sheets = Object.fromEntries(names.map((n, i) => [n, [...files.get(`xl/worksheets/sheet${i + 1}.xml`)!.matchAll(/<row [^>]*>(.*?)<\/row>/gs)].map((r) => Object.fromEntries([...r[1]!.matchAll(/<c r="([A-Z]+)\d+"([^>]*)>(.*?)<\/c>/gs)].map((c) => [c[1]!, /inlineStr/.test(c[2]!) ? plain(/<t[^>]*>(.*?)<\/t>/s.exec(c[3]!)![1]!) : Number(/<v>(.*?)<\/v>/.exec(c[3]!)![1])])))]));
  return { files, names, sheets };
}

function filled() {
  const ctx = testApp(), insta = account(ctx, "instagram", "@shop"), face = account(ctx, "facebook", "The Shop");
  online(ctx, "instagram", insta, 2 * DAY, { views: 1000, likes: 40, comments: 10 }, "=1+1 soups");
  online(ctx, "instagram", insta, 3 * DAY, { views: 500, likes: 10 });
  online(ctx, "facebook", face, 4 * DAY, { likes: 7, "emoji:👍": 7 });
  online(ctx, "facebook", face, HOUR, null);
  online(ctx, "instagram", insta, 35 * DAY, { views: 1000, likes: 30 });
  online(ctx, "instagram", insta, 61 * DAY, { views: 9999, likes: 99 });
  for (const [day, n] of [["2026-12-01", 100], ["2026-12-10", 104], ["2026-12-23", 111]] as const) followers(ctx, insta, day, n);
  return { ctx, insta: `instagram/${insta}`, face: `facebook/${face}` };
}

test("Metrics: every number next to the time before, for all channels and for each one", () => {
  const { ctx, insta, face } = filled();
  const v = metricsView(ctx, 30);
  expect([v.today, v.posts, v.rows.length]).toEqual(["2026-12-23", 4, 4]);
  // Only the 30 days before, not all that is older.
  expect(v.before).toEqual({ posts: 1, views: 1000, responses: 30, rate: 3 });
  expect(v.beforeOf[insta]).toEqual(v.before);
  expect(v.beforeOf[face]).toBeUndefined();
  expect(v.followers[insta]).toEqual([{ day: "2026-12-01", value: 100 }, { day: "2026-12-10", value: 104 }, { day: "2026-12-23", value: 111 }]);
  expect(v.followers[face]).toBeUndefined();
  expect(v.rows.map((r) => r.kind)).toEqual(Array(4).fill("Text only"));
  expect(metricsView(ctx, 7).before).toMatchObject({ posts: 0, views: null });
});

test("the Excel file of all channels: every part can be opened, and the sums are those of the page", () => {
  const { ctx } = filled();
  const report = metricsReport(ctx, 30, null);
  expect(report.file).toBe("metrics-all-channels-2026-12-23-last-30-days");
  const { files, names, sheets } = open(workbook(report.sheets));
  expect([...files.keys()].slice(0, 5)).toEqual(["[Content_Types].xml", "_rels/.rels", "xl/workbook.xml", "xl/_rels/workbook.xml.rels", "xl/styles.xml"]);
  expect(names).toEqual(["Overview", "Channels", "Posts", "By day", "Followers", "All numbers", "Whole channel, 28 days"]);
  const over = sheets.Overview!;
  expect(over.find((r) => r.A === "Views")).toEqual({ A: "Views", B: 1500, C: 1000, D: 50 });
  expect(over.find((r) => r.A === "Responses")).toEqual({ A: "Responses", B: 67, C: 30, D: expect.closeTo(123.33, 1) });
  // The likes of Facebook have no views next to them, so they are not in the rate.
  expect(over.find((r) => r.A === "Responses for every 100 views")!.B).toBe(4);
  expect(sheets.Posts).toHaveLength(5);
  // A text is a text in Excel, also when it looks like a sum. An unknown number is an empty field, not a zero.
  expect(sheets.Posts!.some((r) => r.D === "=1+1 soups")).toBe(true);
  expect(files.get("xl/worksheets/sheet3.xml")).not.toContain("<f>");
  expect(sheets.Channels!.find((r) => r.A === "Facebook Pages")).not.toHaveProperty("D");
  expect(sheets.Followers!.slice(1).map((r) => r.B)).toEqual([100, 104, 111]);
});

test("the file of one channel holds only this channel", () => {
  const { ctx, insta, face } = filled();
  const one = metricsReport(ctx, 30, insta);
  expect(one.file).toBe("metrics-instagram-shop-2026-12-23-last-30-days");
  expect(one.sheets.map((s) => s.name)).not.toContain("Channels");
  expect(one.main.rows).toHaveLength(2);
  expect(JSON.stringify(one.sheets)).not.toMatch(/Facebook Pages|The Shop/);
  expect(csv(metricsReport(ctx, 30, face).main).split("\r\n")).toHaveLength(4);
  expect(() => metricsReport(ctx, 30, "facebook/99")).toThrow(/no numbers of this channel/);
});

test("CSV: a text that looks like a formula stays a text, and commas and quotes survive", () => {
  const out = csv({ name: "x", head: ["A", "B"], rows: [["=HYPERLINK(\"https://x.example\")", -5], ["@you, \"hi\"\nthere", null], ["+44 20", { day: "2026-12-01" }], ["-", { time: "2026-12-01T09:05" }], [null, { link: "https://x.example/?a=1,2" }]] });
  expect(out).toBe("\ufeffA,B\r\n\"'=HYPERLINK(\"\"https://x.example\"\")\",-5\r\n\"'@you, \"\"hi\"\"\nthere\",\r\n'+44 20,2026-12-01\r\n'-,2026-12-01 09:05\r\n,\"https://x.example/?a=1,2\"\r\n");
});

test("Excel: names of sheets and strange signs cannot break the file", () => {
  const sheet = (name: string) => ({ name, head: ["x"], rows: [["a\u0000b\u000b<&>\"👍"], [Number.NaN], [Infinity]] });
  const { files, names } = open(workbook([sheet("All / of: them? [and] a very long name"), sheet("All / of: them? [and] a very long name"), sheet("")]));
  expect(new Set(names).size).toBe(3);
  for (const n of names) expect(n).toMatch(/^[^\\/?*[\]:]{1,31}$/);
  const xml = files.get("xl/worksheets/sheet1.xml")!;
  expect(xml).toContain("ab&lt;&amp;&gt;");
  expect(xml).not.toMatch(/NaN|Infinity|[\u0000-\u0008\u000b]/);
});

test("customers as a file: where they came from and what they bought, and nobody's name or address", () => {
  const { ctx } = filled();
  const who = createContact(ctx, { name: "Ana Private", greeting: "", email: "ana@private.example", phone: "", note: "", groups: [], agreed: true, how: "At the counter", lastOrder: null, found: { way: "channel", network: "instagram", post: 1 } });
  addPurchase(ctx, who, { day: "2026-12-22", amount: 2550 });
  const { file, sheets: [sheet] } = customersReport(ctx, 90);
  expect(file).toBe("customers-2026-12-23-last-90-days");
  expect(sheet!.rows[0]).toEqual(["Instagram", expect.stringContaining("soups"), expect.anything(), 1, 1, 25.5]);
  expect(JSON.stringify(sheet)).not.toMatch(/Ana|private/);
});

test("downloads need the login, have a safe name and stay out of every cache", async () => {
  const app = site();
  expect((await app.call("GET", "/api/results/download")).status).toBe(401);
  await app.login();
  const id = account(app.ctx, "instagram", "@Café \"Zoë\"/../x");
  online(app.ctx, "instagram", id, DAY, { views: 5, likes: 1 });
  const get = (q: string) => app.call("GET", `/api/results/download?${q}`);
  const file = await get("days=30");
  expect([file.status, file.headers.get("content-type"), file.headers.get("content-disposition")]).toEqual([200, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", 'attachment; filename="metrics-all-channels-2026-12-23-last-30-days.xlsx"']);
  expect(file.headers.get("cache-control")).toMatch(/no-store/);
  const one = await get(`days=7&as=csv&channel=instagram/${id}`);
  expect([one.headers.get("content-type"), one.headers.get("content-disposition")]).toEqual(["text/csv; charset=utf-8", expect.stringMatching(/^attachment; filename="metrics-instagram-[a-z0-9-]+-2026-12-23-last-7-days\.csv"$/)]);
  expect((await get("channel=facebook/7")).status).toBe(404);
  // A strange period becomes the usual one.
  expect((await get("days=1e9")).headers.get("content-disposition")).toContain("last-30-days");
  expect((await app.call("GET", "/api/sales/download?days=365")).headers.get("content-disposition")).toContain("customers-2026-12-23-last-365-days.xlsx");
  expect((await app.call("GET", "/api/results?days=30")).json).toMatchObject({ today: "2026-12-23", before: { posts: 0 }, posts: 1 });
});
