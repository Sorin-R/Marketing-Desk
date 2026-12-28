import { expect, test } from "vitest";
import { parsePage } from "../src/server/page.ts";
import { ALIKE, comparePrices, datesIn, likeness, moneyIn, pricesOf, readOffers, readPrices, readProducts, showWhole } from "../src/shared/prices.ts";

const money = (line: string) => moneyIn(line).map((m) => `${m.amount} ${m.currency}`).join(", ");
const prices = (...lines: string[]) => readPrices(lines).prices.map((p) => `${p.name}: ${showWhole(p)}${p.was ? ` was ${p.was}` : ""}`);

test("money: every country writes it in its own way", () => {
  for (const [line, wanted] of [
    ["£6.50", "6.5 GBP"], ["6,50 €", "6.5 EUR"], ["€ 6,50", "6.5 EUR"], ["1.299,00 €", "1299 EUR"], ["1,299.00 €", "1299 EUR"], ["$1,299", "1299 USD"], ["1 299 lei", "1299 RON"], ["25lei", "25 RON"], ["25 RON", "25 RON"], ["12,- €", "12 EUR"], ["CHF 45.–", "45 CHF"],
    ["100 Kč", "100 CZK"], ["45 zł", "45 PLN"], ["200 kr", "200 SEK"], ["12 990 Ft", "12990 HUF"], ["US$ 20", "20 USD"], ["A$20", "20 AUD"], ["45€/h", "45 EUR"], ["€20 €30", "20 EUR, 30 EUR"], ["20 € 30 €", "20 EUR, 30 EUR"], ["Soup 1 €5", "5 EUR"], ["£12 500 guests", "12 GBP"],
    // No prices.
    ["10 ft", ""], ["£2m raised", ""], ["$5k", ""], ["0 €", ""], ["Call 020 7946 0000", ""], ["Open 9:00 to 17:00", ""], ["24 crates", ""], ["In 2027", ""], ["6 99 €", ""],
  ] as const) expect(money(line), line).toBe(wanted);
});

test("one line: the name, the unit, and what is no price at all", () => {
  expect(prices("Tomato soup ........ £6.50", "Haircut (long hair) from £45", "Boiler service – £90 per visit", "Lawn mowing: £25/hour", "£35 Dog walking", "Turf 4,50 € pro m²", "Cut & finish 45 min £38", "Consultație 100 lei / oră", "Haarschnitt ab 35 €", "Hire a van £60 a day, £300 per week", "Fence panel £20 – £40")).toEqual([
    "Tomato soup: £6.50", "Haircut (long hair): from £45", "Boiler service: £90 per visit", "Lawn mowing: £25 per hour", "Dog walking: £35", "Turf: €4.50 per m²", "Cut & finish 45 min: £38", "Consultație: lei 100 per hour".replace("lei 100", showWhole({ amount: 100, currency: "RON", unit: "", least: false })),
    "Haarschnitt: from €35", "Hire a van: £60 per day", "Hire a van: £300 per week", "Fence panel: from £20",
  ]);
  // A saving, a condition, a basket, a whole sentence.
  expect(prices("Free delivery over £50", "Save £10 today", "Basket £0.00", "Subtotal: £12", "£10 off your first order", "Versandkostenfrei ab 50 €", "Livrare gratuită la comenzi peste 200 lei", "Our service starts at £90 and most of our customers choose it because it includes everything.")).toEqual([]);
});

test("old and new price: in one line, in words, and one below the other", () => {
  expect(prices("Garden tidy was £120 now £99", "Sofa cleaning £80 £60", "Oak table", "£400", "£320", "Chair", "£80")).toEqual(["Garden tidy: £99 was 120", "Sofa cleaning: £60 was 80", "Oak table: £320 was 400", "Chair: £80"]);
  expect(prices("Oak table", "£20.00 Original price was: £20.00. £15.00 Current price is: £15.00.", "Add to cart")).toEqual(["Oak table: £15 was 20"]);
});

test("cards: the title above a price is its name, also with a description between them", () => {
  expect(prices("Tomato soup", "£6.50", "Add to basket", "Lentil soup", "£7.00", "Add to basket", "Pea soup", "£5.90", "Add to basket")).toEqual(["Tomato soup: £6.50", "Lentil soup: £7", "Pea soup: £5.90"]);
  expect(prices("Soups", "Tomato soup", "Fresh tomatoes and cream", "£6.50", "Lentil soup", "Red lentils and cumin", "£7.00", "Mains", "Pie", "Beef and ale in pastry", "£12", "Fish", "Cod, chips and peas", "£14.50")).toEqual(["Tomato soup: £6.50", "Lentil soup: £7", "Pie: £12", "Fish: £14.50"]);
  expect(prices("Starter", "$9", "/month", "Pro", "$29", "/month")).toEqual(["Starter: $9 per month", "Pro: $29 per month"]);
  // Nobody can say what these are for, so the app says so instead of guessing.
  expect(readPrices(["£5", "£6", "£7"])).toEqual({ prices: [], unnamed: 3 });
  // The small and the large one.
  expect(prices("Soup £5", "Soup £7", "Soup £5")).toEqual(["Soup: £5", "Soup (2): £7"]);
});

test("what a shop tells search engines counts more than its words, if it is there", () => {
  const page = parsePage(`<html><script>var a = "</p>";</script><SCRIPT type="application/ld+json">{"@graph":[
    {"@type":"Product","name":"Oak  table","offers":{"@type":"Offer","price":"1,299.00","priceCurrency":"GBP"},"review":{"name":"x","offers":{"price":1,"priceCurrency":"GBP"}}},
    {"@type":"Product","name":"Mug","offers":[{"price":9,"priceCurrency":"EUR"},{"price":"5","priceCurrency":"EUR"}]},
    {"@type":"LocalBusiness","name":"Shop","hasOfferCatalog":{"itemListElement":[{"@type":"Offer","price":90,"priceCurrency":"GBP","itemOffered":{"@type":"Service","name":"Boiler service"}}]}}]}</SCRIPT>
    <script type="application/ld+json">{broken</script><p>Oak table from our workshop</p>`, "https://shop.example/");
  expect(page.data).toHaveLength(2);
  expect(pricesOf(page.text.split("\n"), page.data).prices.map((p) => p.line)).toEqual(["Oak table: £1,299", "Mug: from €5", "Boiler service: £90"]);
  // Somebody else's page can hold anything.
  const deep = `${"[".repeat(50_000)}${"]".repeat(50_000)}`;
  expect(readProducts([deep, "null", "3", JSON.stringify({ offers: { price: "free", priceCurrency: "GBP" } })])).toEqual([]);
});

test("offers: what they say, and when they begin and end", () => {
  const [today, one] = ["2026-12-28", (line: string) => readOffers([line], "2026-12-28").map((o) => [o.starts, o.ends])[0]];
  for (const [line, wanted] of [
    ["20% off all sofas until 31 January", [null, "2027-01-31"]], ["Winter sale ends 5th Jan 2027", [null, "2027-01-05"]], ["15 % Rabatt bis 31.01.", [null, "2027-01-31"]], ["Reducere 10% până la 15 februarie", [null, "2027-02-15"]], ["Offer ends 01/31/2027: 20% off", [null, "2027-01-31"]],
    ["10% off from 2 January to 15 January", ["2027-01-02", "2027-01-15"]], ["Free delivery on orders over £50", [null, null]], ["The second bowl is half price every Thursday", [null, null]], ["Open 24/7, 10% off for students", [null, null]],
    ["Sale", undefined], ["We are 100% natural", undefined], ["Do you provide free quotes?", undefined], ["Our offers", undefined], ["Tomato soup £6.50", undefined],
  ] as const) expect(one(line), line).toEqual(wanted);
  expect(datesIn("From 3 May 2027 to June 4th", today).map((d) => d.date)).toEqual(["2027-05-03", "2027-06-04"]);
  expect(datesIn("31 February, 6.50 and 24/7", today)).toEqual([]);
});

test("two days: moved, new, gone, and only written in another way", () => {
  const read = (...l: string[]) => readPrices(l).prices;
  const { changed, renamed, same, gone, added } = comparePrices(read("Tomato soup £6.50", "Lentil soup £7", "Pea soup £5", "Garden tidying £40"), read("Tomato Soup: £5.90", "Lentil soup £7", "Garden tidying and clearing £40", "Bread £2"));
  expect(changed.map((m) => [m.before.amount, m.after.amount])).toEqual([[6.5, 5.9]]);
  expect(same).toHaveLength(1);
  expect(renamed.map((m) => m.after.name)).toEqual(["Garden tidying and clearing"]);
  expect([gone.map((p) => p.name), added.map((p) => p.name)]).toEqual([["Pea soup"], ["Bread"]]);
  expect(likeness("Haircuts for women", "Women haircut")).toBe(1);
  expect(likeness("Tomato soup", "Oak table")).toBe(0);
  expect(likeness("Bread", "Our fresh bread")).toBeGreaterThan(ALIKE);
  for (const other of ["Pea soup", "Soup of the day", "Lentil soup"]) expect(likeness("Tomato soup", other), other).toBeLessThan(ALIKE);
  // Two soups for the same price are not one soup with a new name.
  expect(comparePrices(read("Lentil soup £7"), read("Onion soup £7"))).toMatchObject({ renamed: [], gone: [{ name: "Lentil soup" }], added: [{ name: "Onion soup" }] });
});

test("a page made to be slow is read as fast as any other", () => {
  const start = performance.now();
  for (const bad of ["£1,111", "1.111", "a £", " ", "(incl", ".", "from ", "1 jan ", "£", "save ", "winter ", "1 € "]) {
    const lines = Array<string>(3_000).fill(bad.repeat(Math.ceil(300 / bad.length)));
    readPrices(lines);
    readOffers(lines, "2026-12-28");
  }
  parsePage("<script".repeat(200_000), "https://shop.example/");
  parsePage('<script type="application/ld+json">'.repeat(50_000), "https://shop.example/");
  expect(performance.now() - start).toBeLessThan(4_000);
});
