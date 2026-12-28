/**
 * Prices and offers in the words of a page. No AI takes part in it. A page comes from strangers, so every line is short
 * before a pattern looks at it, and every pattern has an end.
 */

export interface Money { amount: number; currency: string; from: number; to: number }
export interface Price {
  name: string;
  amount: number;
  /** Three letters, such as EUR. */
  currency: string;
  /** "" or one of UNITS. */
  unit: string;
  /** "from £20": the lowest of several. */
  least: boolean;
  /** The higher price that the page crosses out beside it. */
  was: number | null;
  /** Where it stands on the page, word for word. */
  line: string;
}

export const UNITS = { hour: "per hour", day: "per day", night: "per night", week: "per week", month: "per month", year: "per year", person: "per person", m2: "per m²", kg: "per kg", piece: "each", visit: "per visit" } as const;
export type Unit = keyof typeof UNITS;

const LONGEST = 300;
/** In a longer line the price is part of a story, and nobody can say what it is for. */
const STORY = 170;
export const MOST_PRICES = 200;

// Money

const SIGNS: Record<string, string> = {
  "£": "GBP", "€": "EUR", $: "USD", "¥": "JPY", "₹": "INR", "₺": "TRY", "₽": "RUB", "₴": "UAH", "₪": "ILS", "₩": "KRW", "₫": "VND", "฿": "THB", "₦": "NGN", "₱": "PHP",
  us$: "USD", a$: "AUD", au$: "AUD", c$: "CAD", ca$: "CAD", nz$: "NZD", hk$: "HKD", s$: "SGD", r$: "BRL",
  "zł": "PLN", "kč": "CZK", "лв": "BGN", "руб": "RUB", "грн": "UAH", euro: "EUR", euros: "EUR", lei: "RON", leu: "RON", kr: "SEK", ft: "HUF", tl: "TRY", rs: "INR",
};
const SYMBOL = String.raw`(?:US|AU|CA|NZ|HK|A|C|S|R)?\$|[£€¥₹₺₽₴₪₩₫฿₦₱]`;
/** Letters stand alone, but a number may touch them, as in 25lei. */
const alone = (list: string) => String.raw`(?<!\p{L})(?:${list})(?!\p{L})`;
const BEFORE = `${SYMBOL}|${alone("EUR|GBP|USD|CHF|RON|PLN|SEK|NOK|DKK|CZK|HUF|AUD|CAD|NZD|INR|ZAR|AED|MDL|Rs\\.?|kr\\.?")}`;
const AFTER = `${SYMBOL}|${alone("EUR|Eur|eur|Euros?|euros?|EURO|GBP|USD|CHF|RON|ron|Ron|lei|Lei|LEI|leu|PLN|zł|SEK|NOK|DKK|kr|Kr|CZK|Kč|HUF|Ft|AUD|CAD|NZD|INR|ZAR|AED|MDL|BGN|лв|TRY|TL|RUB|руб|UAH|грн|JPY|BRL|SGD|HKD")}`;
const CENTS = String.raw`(?:[.,]\d{1,2})?(?!\d)`;
/** 1,299.00 or 1.299 or 6.50. Behind the sign, a space ends the number: "£12 500 guests" are twelve pounds. */
const TIGHT = String.raw`(?:\d{1,3}(?:[.,'’]\d{3})+${CENTS}|\d{1,7}${CENTS})`;
const LOOSE = String.raw`(?:\d{1,3}(?:[ .,'’]\d{3})+${CENTS}|\d{1,7}${CENTS})`;
const MONEY = new RegExp(String.raw`(?<c1>${BEFORE})\s?(?<n1>${TIGHT})(?:[.,][-–—]{1,2})?|(?<![\d.,])(?<n2>${LOOSE})(?:[.,][-–—]{1,2})?\s?(?<c2>${AFTER})(?!\d)`, "gu");

/** 1.299,50 and 1,299.50 are the same. Two digits at the end are cents, three are thousands. */
function numberOf(text: string): number {
  const cents = /^(.*\d)[.,](\d{1,2})$/.exec(text);
  const whole = (cents?.[1] ?? text).replace(/[ .,'’]/g, "");
  return Number(`${whole}.${cents?.[2] ?? "0"}`);
}

/** £2m is no price, and neither is 5 k. */
const HUGE = /^\s?(?:m|mn|mil|mio|mln|million|millionen|milioane|bn|billion|mrd|miliarde|k|tn)(?![\p{L}\d²³/])/iu;

export function moneyIn(line: string): Money[] {
  const text = line.slice(0, LONGEST);
  const found: Money[] = [];
  for (const m of text.matchAll(MONEY)) {
    const sign = (m.groups!.c1 ?? m.groups!.c2)!.toLowerCase().replace(/\.$/, "");
    const amount = numberOf((m.groups!.n1 ?? m.groups!.n2)!);
    const to = m.index + m[0].length;
    // Ten feet are written like ten forints. And in "6 99 €" the sign of the cents got lost.
    if (!(amount > 0) || (sign === "ft" && amount < 100) || HUGE.test(text.slice(to)) || (m.groups!.n2?.length === 2 && /\d $/.test(text.slice(0, m.index)))) continue;
    found.push({ amount, currency: SIGNS[sign] ?? sign.toUpperCase(), from: m.index, to });
  }
  return found;
}

export function showPrice(amount: number, currency: string, lang = "en"): string {
  const whole = Number.isInteger(amount) ? { minimumFractionDigits: 0, maximumFractionDigits: 0 } : { minimumFractionDigits: 2, maximumFractionDigits: 2 };
  if (!/^[A-Z]{3}$/.test(currency)) return new Intl.NumberFormat(lang, whole).format(amount);
  return new Intl.NumberFormat(lang, { style: "currency", currency, currencyDisplay: "narrowSymbol", ...whole }).format(amount);
}
export const showWhole = (p: Pick<Price, "amount" | "currency" | "unit" | "least">, lang?: string): string =>
  `${p.least ? "from " : ""}${showPrice(p.amount, p.currency, lang)}${p.unit ? ` ${UNITS[p.unit as Unit] ?? p.unit}` : ""}`;

// Words around a price

const UNIT_WORDS: [Unit, string][] = [
  ["hour", "hour|hr|hrs|h|std\\.?|stunde|or[aă]|heure|hora|uur|godz\\.?"], ["day", "day|tag|zi|jour|d[ií]a|giorno|dag|dzie[nń]"], ["night", "night|nacht|noapte|nuit|noche|notte|nat"], ["week", "week|wk|woche|s[aă]pt[aă]m[aâ]n[aă]|semaine|semana|settimana|uge|vecka"],
  ["month", "month|mo|mth|monat|lun[aă]|mois|mes|mese|maand|måned|månad|miesi[aą]c|mies\\.?"], ["year", "year|yr|jahr|an|année|año|anno|jaar|år|rok"], ["person", "person|pers\\.?|people|adult|guest|head|pp|gast|persoan[aă]|personne|persona|persoon"],
  ["m2", "m²|m2|mp|sqm|sq\\.? ?m|qm|square met(?:er|re)"], ["kg", "kg|kilo|kilogram"], ["piece", "item|piece|pc|pcs|unit|stück|stk\\.?|buc\\.?|bucat[aă]|pièce|pieza|pezzo|stuk"], ["visit", "visit|session|treatment|appointment|besuch|sitzung|termin|vizit[aă]|ședinț[aă]|sedint[aă]|séance|sesión|seduta"],
];
const UNIT = new RegExp(String.raw`^\s?(?:(?:\/|per|pro|je|p\.|pe|par|por|al|all'|a|à|an|za)\s?(?:${UNIT_WORDS.map(([u, w]) => `(?<${u}>${w})`).join("|")})|(?<pp>pp|p\.p\.|p\/p)|(?<each>each|apiece|ea\.?|ph))(?![\p{L}\d²])`, "iu");
function unitAt(rest: string): { unit: Unit | ""; length: number } {
  const m = UNIT.exec(rest.slice(0, 40));
  if (!m) return { unit: "", length: 0 };
  const g = m.groups!;
  const unit = g.each ? (/ph/i.test(g.each) ? "hour" : "piece") : g.pp ? "person" : UNIT_WORDS.find(([u]) => g[u] !== undefined)![0];
  return { unit, length: m[0].length };
}

const LEAST = /(?:^|[\s(])(?:from|starting (?:at|from)|starts (?:at|from)|as low as|ab|de la|începând (?:de la|cu)|à partir de|dès|desde|a partire da|da|vanaf|fra|från|od|от)(?:\s(?:just|only|nur|doar|seulement|solo))?\s*:?\s*$/iu;
/** The number behind these words is a condition or a saving, not what something costs. */
const NOT_BEFORE = /(?:over|above|under|below|up to|less than|more than|at least|minimum|(?<!\d\s?)min\.?|spend|save|saving|orders? of|worth|value of|über|unter|bis zu|mindestens|mindestbestellwert|sparen?|ersparnis|peste|sub|până la|pana la|minim|economise[sș]ti|reducere de|plus de|moins de|jusqu'à|économisez|más de|menos de|hasta|ahorra|oltre|sotto|fino a|risparmi|deposit|anzahlung|avans|voucher|gutschein)(?:\s+(?:von|de|a|of|only|einem|einer))?\s*:?\s*$/iu;
const NOT_AFTER = /^\s?(?:off|discount|voucher|gift|cash ?back|deposit|refund|bonus|credit|rabatt|gutschein|nachlass|reducere|discount|de réduction|de descuento|di sconto|korting|minimum|or more|and over|and above|\+? ?spend)(?!\p{L})/iu;
/** "Free delivery from £25" names a condition too. A gluten free bread is no such thing. */
const FREE = /free (?:uk |local |next[- ]day )?(?:delivery|shipping|postage|returns|collection|parking)|(?:delivery|shipping|postage) (?:is )?free|versandkostenfrei|kostenlose[rn]? (?:versand|lieferung)|(?:livrare|transport)[\p{L} ]{0,12} gratuit|livraison (?:gratuite|offerte)|env[ií]o gratis|spedizione gratuita|gratis (?:verzending|lieferung|versand)/iu;
const CART = /(?:^|\s)(?:basket|cart|bag|sub-?total|total|warenkorb|zwischensumme|coș|cos|panier|carrito|carrello|balance)(?:\s|:|$)/iu;
const WAS = /(?<!\p{L})(?:was|rrp|original(?:ly)?|instead of|regular|before|old price|list price|statt|uvp|vorher|bisher|înainte|inainte|în loc de|in loc de|preț vechi|pret vechi|au lieu de|avant|antes|prima|invece di)(?!\p{L})/iu;
const NOW = /(?<!\p{L})(?:now|current|sale|today|jetzt|nur noch|acum|maintenant|ahora|adesso|new price|preț nou|pret nou)(?!\p{L})/iu;
const DASH = /^\s*(?:-|–|—|to|bis|până la|pana la|à|al?|hasta|tot)\s*$/iu;

const letters = (s: string): number => (s.match(/\p{L}/gu) ?? []).length;
const EDGE = /^[\s\p{P}\p{S}]+|[\s\p{P}\p{S}]+$/gu;
/** Words at the end of a name that only lead to the price. */
const LEADS = /(?:^|\s)(?:from|only|just|now|was|price|prices|costs?|starting|starts|at|for|is|are|ab|nur|jetzt|preis|kostet|für|de la|doar|acum|preț|pret|costă|pentru|dès|seulement|prix|pour|desde|solo|precio|por|da|prezzo|per|rrp|sale|original|current|à partir de)$/iu;
function clean(label: string): string {
  let s = label.replace(/\.{3,}|…|_{3,}|·{2,}/g, " ").replace(/\((?:incl|excl|inc|ex|plus|\+)[^)]*\)?/giu, " ").replace(/\s+/g, " ");
  for (let i = 0; i < 4; i++) {
    // A bracket at the end belongs to the name: "Haircut (long hair)".
    const next = s.replace(EDGE, (m, at: number) => (at > 0 && /^[)%²+!?]/.test(m) ? m[0]! : "")).replace(LEADS, "");
    if (next === s) break;
    s = next;
  }
  return s.slice(0, 120).trim();
}
const NO_NAME = /^(?:statt|uvp|instead of|old price|new price|înainte|inainte|avant|au lieu de|antes|prima|prices?|pricing|cost|fee|rates?|from|now|was|sale|only|total|subtotal|rrp|each|new|hot|best ?seller|popular|in stock|out of stock|sold out|add to (?:cart|basket|bag)|buy(?: now)?|book(?: now| online)?|order(?: now)?|select options|choose options|quick (?:view|shop|buy)|read more|learn more|more(?: info| details)?|details|view(?: details| product| all)?|see more|show more|enquire(?: now)?|contact us|call us|get (?:a )?quote|size|qty|quantity|(?:incl|excl|inc|ex|plus)\.? .{0,24}|vat .{0,16}|preis|preise|in den warenkorb|mehr(?: erfahren)?|jetzt (?:kaufen|buchen)|zum produkt|zzgl\.? .{0,24}|preț(?:uri)?|pret(?:uri)?|adaugă în coș|adauga in cos|vezi (?:detalii|mai mult|produsul)|detalii|comandă|comanda|rezervă|rezerva|ajouter au panier|en savoir plus|añadir al carrito|ver más|aggiungi al carrello|scopri di più|.{0,12}\d(?:[.,]\d)? ?(?:out of|von|din|\/) ?5.{0,20}|\(?\d+\)? ?(?:reviews?|ratings?|bewertungen|recenzii|avis|reseñas))$/iu;
/** Words that go on with a sentence, so what follows is no name. */
const GOES_ON = /^(?:and|or|with|without|including|using|to|per|which|when|if|then|und|oder|mit|inkl|inklusive|și|si|sau|cu|et|ou|avec|y|con|e)\s/u;
const isName = (s: string): boolean => letters(s) >= 3 && !NO_NAME.test(s) && !GOES_ON.test(s);
/** "Our service starts at £90, and most people choose it." */
const sentence = (line: string): boolean => line.length > STORY || (line.length > 60 && /[.!?:]$/.test(line.trim()) && wordsOf(line).filter((w) => /\p{L}/u.test(w)).length > 9);

interface Item { price: Price; /** It stands alone on its line. */ bare: boolean; at: number }

/** Finds what a page asks for its things. `unnamed`: so many prices stand there without anybody being able to say what they are for. */
export function readPrices(all: string[], most = MOST_PRICES): { prices: Price[]; unnamed: number } {
  const lines = all.map((l) => l.slice(0, LONGEST));
  const money = lines.map((l) => (/\d/.test(l) ? moneyIn(l) : []));
  // "Add to cart" and its friends in all languages stand below every product.
  const often = new Map<string, number>();
  for (const l of lines) often.set(l, (often.get(l) ?? 0) + 1);
  const usable = (i: number) => !money[i]!.length && (often.get(lines[i]!) ?? 0) < 3 && isName(clean(lines[i]!)) && lines[i]!.length <= STORY;

  /** The lines between the price before and this one that could be its name. */
  const above = (i: number): number[] => {
    const list: number[] = [];
    for (let j = i - 1; j >= 0 && i - j <= 9 && !money[j]!.length; j--) if (usable(j)) list.unshift(j);
    return list;
  };
  const bare = lines.flatMap((l, i) => (money[i]!.length && !letters(clean(rest(l, money[i]!))) && !money[i - 1]?.length ? [i] : []));
  // With a title, a description and then the price, the title is not the nearest line. So the usual distance on this page counts.
  const counts = bare.slice(1).map((i) => above(i).length).filter((n) => n > 0);
  const usual = [1, 2, 3, 4].find((n) => counts.length >= 2 && counts.filter((c) => c === n).length >= counts.length * 0.6) ?? 0;
  const nameAbove = (i: number): string | null => {
    const list = above(i);
    if (usual && list.length >= usual) return clean(lines[list.at(-usual)!]!);
    // A whole sentence describes something. Its title stands above it.
    const title = list.toReversed().find((j) => lines[j]!.length <= 70 && !/[.!?]$/.test(lines[j]!));
    return title === undefined ? null : clean(lines[title]!);
  };

  const items: Item[] = [];
  let unnamed = 0;
  for (const [i, line] of lines.entries()) {
    const list = money[i]!;
    if (!list.length || list.length > 6 || sentence(line) || (line.length < 40 && CART.test(line)) || FREE.test(line)) continue;
    const real = list.filter((m) => !NOT_BEFORE.test(line.slice(Math.max(0, m.from - 40), m.from)) && !NOT_AFTER.test(line.slice(m.to, m.to + 40)));
    if (!real.length) continue;
    const units = real.map((m) => unitAt(line.slice(m.to)));
    /** The words before each price, and behind the last one. */
    const parts = [...real, null].map((m, k) => { const before = real[k - 1]; return line.slice(before ? before.to + units[k - 1]!.length : 0, m?.from ?? undefined); });
    const least = (k: number) => LEAST.test(parts[k]!);
    const make = (k: number, name: string, more: Partial<Price> = {}): Price => ({ name, amount: real[k]!.amount, currency: real[k]!.currency, unit: units[k]!.unit, least: least(k), was: null, line: line.trim(), ...more });
    const label = (k: number) => clean(parts[k]!);
    const amounts = [...new Set(real.map((m) => m.amount))];
    const one = new Set(real.map((m) => m.currency)).size === 1;

    let found: Price[] = [];
    if (real.length === 1 || (one && amounts.length === 1)) found = [make(0, label(0))];
    else if (one && amounts.length === 2 && (WAS.test(line) || NOW.test(line))) found = [make(real.findIndex((m) => m.amount === Math.min(...amounts)), label(0), { was: Math.max(...amounts), least: false })];
    // "£60 a day, £300 per week"
    else if (one && units.every((u) => u.unit) && new Set(units.map((u) => u.unit)).size === real.length && real.every((_, k) => !k || !isName(label(k)))) found = real.map((_, k) => make(k, label(0)));
    else if (one && real.length === 2 && DASH.test(parts[1]!)) found = [make(0, label(0), { least: true, unit: units[1]!.unit || units[0]!.unit })];
    // Crossed out, which the words alone do not show.
    else if (one && amounts.length === 2 && letters(parts[1]!) < 2) found = amounts[0]! > amounts[1]! ? [make(real.findIndex((m) => m.amount === amounts[1]), label(0), { was: amounts[0]! })] : [make(0, label(0), { least: true })];
    else if (real.every((_, k) => isName(label(k)))) found = real.map((_, k) => make(k, k && !/\s/.test(label(k)) ? `${label(0)}, ${label(k)}`.slice(0, 120) : label(k)));
    else if (!isName(label(0)) && real.every((_, k) => isName(label(k + 1)))) found = real.map((_, k) => make(k, label(k + 1)));
    else found = [make(0, label(0), { least: true })];

    for (const p of found) {
      let alone = false;
      if (!isName(p.name)) {
        const behind = clean(parts.at(-1)!);
        alone = !isName(behind);
        const name = alone ? nameAbove(i) : behind;
        // The old and the new price often stand in two lines, one below the other.
        const last = items.at(-1);
        if (alone && last && last.at === i - 1 && last.bare && last.price.currency === p.currency && last.price.amount !== p.amount) {
          const [low, high] = [Math.min(last.price.amount, p.amount), Math.max(last.price.amount, p.amount)];
          if (low < high) Object.assign(last.price, { amount: low, was: high, line: low === p.amount ? p.line : last.price.line });
          last.at = i;
          continue;
        }
        if (name === null) { unnamed++; continue; }
        p.name = name;
        // The unit often has a line of its own.
        if (alone && !p.unit && found.length === 1 && !money[i + 1]?.length) { const u = unitAt(lines[i + 1] ?? ""); if (u.unit && u.length >= lines[i + 1]!.trim().length) p.unit = u.unit; }
      }
      items.push({ price: p, bare: alone, at: i });
    }
  }
  return { prices: numbered(items.map((x) => x.price)).slice(0, most), unnamed };
}
/** A line without its prices and what belongs to them. */
function rest(line: string, list: Money[]): string {
  let out = "", at = 0;
  for (const m of list) { out += `${line.slice(at, m.from)} `; at = m.to + unitAt(line.slice(m.to)).length; }
  return (out + line.slice(at)).replace(LEAST, " ");
}

const plain = (s: string): string => s.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
export const wordsOf = (s: string): string[] => plain(s).match(/[\p{L}\p{N}]+/gu) ?? [];
/** The same thing has the same key at every look, also when a dot or a big letter changes. */
export const keyOf = (p: Pick<Price, "name" | "unit">): string => `${wordsOf(p.name).join(" ")}${p.unit ? ` / ${p.unit}` : ""}`;

/** The same thing twice is one thing. With another price it is another one, such as the small and the large bowl, and gets a number. */
function numbered(list: Price[]): Price[] {
  const seen = new Map<string, Price[]>();
  return list.flatMap((p) => {
    const key = keyOf(p), same = seen.get(key) ?? [];
    if (same.some((x) => x.amount === p.amount && x.currency === p.currency)) return [];
    seen.set(key, [...same, p]);
    return [same.length ? { ...p, name: `${p.name} (${same.length + 1})` } : p];
  });
}

/**
 * Many shops write their products a second time for search engines, in a fixed form (JSON-LD). There, nothing has to be guessed.
 * `blocks` are the texts of these parts.
 */
export function readProducts(blocks: string[], most = MOST_PRICES): Price[] {
  const found: Price[] = [];
  let steps = 0;
  const text = (v: unknown): string => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, 120) : "");
  const amountOf = (v: unknown): number => (typeof v === "number" ? v : typeof v === "string" && /^\s*\d[\d.,' ]*\s*$/.test(v.slice(0, 40)) ? numberOf(v.trim()) : 0);
  type Thing = Record<string, unknown>;
  const list = (v: unknown): Thing[] => (Array.isArray(v) ? v : [v]).filter((x): x is Thing => typeof x === "object" && x !== null);
  const units: Record<string, Unit> = { HUR: "hour", DAY: "day", WEE: "week", MON: "month", ANN: "year", MTK: "m2", KGM: "kg", C62: "piece" };
  const priceOf = (o: Thing): Pick<Price, "amount" | "currency" | "unit" | "least" | "was"> | null => {
    const specs = list(o.priceSpecification), old = specs.find((s) => /ListPrice|StrikethroughPrice/i.test(String(s.priceType))), spec = specs.find((s) => s !== old) ?? {};
    const lowest = amountOf(o.lowPrice);
    const amount = amountOf(o.price) || lowest || amountOf(spec.price) || amountOf(spec.minPrice);
    const currency = (text(o.priceCurrency) || text(spec.priceCurrency)).toUpperCase();
    if (!(amount > 0) || !/^[A-Z]{3}$/.test(currency)) return null;
    const before = old ? amountOf(old.price) : 0;
    const unit = units[text(spec.unitCode).toUpperCase()] ?? (text(spec.unitText) ? unitAt(` per ${text(spec.unitText)}`).unit : "");
    return { amount, currency, unit, least: !amountOf(o.price) && lowest > 0 && amountOf(o.highPrice) > lowest, was: before > amount ? before : null };
  };
  const walk = (v: unknown, depth: number, inside: string): void => {
    if (depth > 12 || ++steps > 20_000 || found.length >= most || typeof v !== "object" || v === null) return;
    if (Array.isArray(v)) return v.forEach((x) => walk(x, depth + 1, inside));
    const o = v as Thing;
    const name = text(o.name) || inside;
    const offers = list(o.offers);
    const kind = String(o["@type"]);
    if (/Offer/.test(kind) && !offers.length) {
      const p = priceOf(o), of = text(list(o.itemOffered)[0]?.name) || name;
      if (p && letters(of) >= 3) found.push({ name: of, ...p, line: `${of}: ${showWhole(p)}` });
      return;
    }
    // Variants of one product have the same name and often the same price. The lowest stands for all.
    const own = offers.flatMap((x) => (list(x.itemOffered).length || list(x.offers).length ? [] : (priceOf(x) ?? [])));
    if (own.length && letters(name) >= 3 && !/Organization|LocalBusiness|Store|Restaurant/.test(kind)) {
      const low = own.reduce((a, b) => (b.amount < a.amount ? b : a));
      const p = { ...low, least: low.least || own.some((x) => x.amount !== low.amount) };
      found.push({ name, ...p, line: `${name}: ${showWhole(p)}` });
      return;
    }
    for (const [k, x] of Object.entries(o)) if (typeof x === "object" && !/^(?:review|aggregateRating|author|publisher|image|address|isRelatedTo|isSimilarTo)$/.test(k)) walk(x, depth + 1, name);
  };
  for (const b of blocks) {
    try {
      walk(JSON.parse(b), 0, "");
    } catch {
      // A website with a mistake in this part. Its words are still there to read.
    }
  }
  return numbered(found);
}

/** Whichever of the two ways finds more. */
export function pricesOf(lines: string[], blocks: string[]): { prices: Price[]; unnamed: number } {
  const sure = readProducts(blocks), read = readPrices(lines);
  return sure.length && sure.length >= read.prices.length ? { prices: sure, unnamed: 0 } : read;
}

// The same page on two days

/** From here on, two names mean the same thing. "Bread" is "Fresh bread". "Lentil soup" and "Tomato soup" have half of their words in common, and are two soups. */
export const ALIKE = 0.6;
/** Words that say nothing about a product. "Pea" and "cut" are as short and say a lot. */
const SMALL = new Set("the and for with our your from per all new und mit der die das den für von zum zur bei ein eine les des une avec pour los las con para del una gli per della het een met voor cele din pentru sau".split(" "));
/** How much two names have in common: 1 is the same, 0 is nothing. */
export function likeness(a: string, b: string): number {
  const strong = (s: string) => new Set(wordsOf(s).filter((w) => (w.length > 2 && !SMALL.has(w)) || /\d/.test(w)));
  const [x, y] = [strong(a), strong(b)];
  if (!x.size || !y.size) return wordsOf(a).join(" ") === wordsOf(b).join(" ") ? 1 : 0;
  // "Haircut" and "haircuts", "soup" and "soups".
  const has = (set: Set<string>, w: string) => set.has(w) || [...set].some((o) => Math.min(o.length, w.length) > 3 && (o.startsWith(w) || w.startsWith(o)) && Math.abs(o.length - w.length) <= 2);
  return ([...x].filter((w) => has(y, w)).length + [...y].filter((w) => has(x, w)).length) / (x.size + y.size);
}

export interface Moved<A, B> { before: A; after: B }
/** What happened to the prices of a page. `renamed`: only the words are new. */
export function comparePrices<T extends Pick<Price, "name" | "unit" | "amount" | "currency" | "was" | "least">>(before: T[], after: Price[]): { changed: Moved<T, Price>[]; renamed: Moved<T, Price>[]; same: Moved<T, Price>[]; gone: T[]; added: Price[] } {
  const old = new Map(before.map((p) => [keyOf(p), p]));
  const out = { changed: [] as Moved<T, Price>[], renamed: [] as Moved<T, Price>[], same: [] as Moved<T, Price>[], gone: [] as T[], added: [] as Price[] };
  const equal = (a: T, b: Price) => a.amount === b.amount && a.currency === b.currency && (a.was ?? 0) === (b.was ?? 0);
  for (const p of after) {
    const was = old.get(keyOf(p));
    if (!was) { out.added.push(p); continue; }
    old.delete(keyOf(p));
    (equal(was, p) ? out.same : out.changed).push({ before: was, after: p });
  }
  for (const was of old.values()) {
    // Somebody corrected the name. That is no new product.
    const i = out.added.findIndex((p) => equal(was, p) && p.unit === was.unit && likeness(p.name, was.name) >= ALIKE);
    if (i < 0) out.gone.push(was);
    else out.renamed.push({ before: was, after: out.added.splice(i, 1)[0]! });
  }
  return out;
}

// Offers

export interface Offer { text: string; /** 2027-01-31, if the page says so. */ starts: string | null; ends: string | null }

const PERCENT = /(?:-|−|–)\s?\d{1,2}\s?%|\d{1,2}\s?%\s?(?:off|discount|less|cheaper|rabatt|nachlass|günstiger|reducere|discount|mai ieftin|de réduction|de remise|moins cher|de descuento|dto|di sconto|korting|taniej|rabat)|(?:save|saving|up to|sparen?|bis zu|economise[sș]ti|reducere(?: de)?|jusqu'à|ahorra|hasta|risparmia|fino al?)\s+(?:de )?\d{1,2}\s?%/iu;
const SAVE = /(?:save|sparen?|economise[sș]ti|économisez|ahorra|risparmia)\s+(?:up to |bis zu |până la )?(?:[£€$]\s?\d|\d+(?:[.,]\d+)?\s?(?:€|lei|ron|kr))|[£€$]\s?\d+(?:[.,]\d+)?\s?off(?!\p{L})/iu;
const DEAL = /(?<!\p{L})(?:2 for 1|two for one|3 for 2|buy \w+,? get|bogo|half[- ]price|(?:second|2nd) .{0,30}(?:free|half)|special offer|limited(?:[- ]time)? offer|introductory (?:offer|price)|(?:winter|summer|spring|autumn|christmas|january|new year|end of season|clearance|flash|black friday|cyber monday)[\w' ]{0,12} (?:sale|offer|deal)s?|black friday|cyber monday|free (?:delivery|shipping|trial|month|gift|installation|fitting|survey|sample|dessert|drink|coffee|consultation|quote)s?|(?:delivery|shipping|installation|fitting) is free|kostenlose[rsn]? \p{L}+|gratis \p{L}+|zum halben preis|versandkostenfrei|sonderangebot|aktionspreis|transport gratuit|livrare gratuită|livrare gratuita|ofertă specială|oferta speciala|promoți[ea]|promoti[ea]|livraison (?:gratuite|offerte)|offre spéciale|soldes|envío gratis|oferta especial|rebajas|spedizione gratuita|offerta speciale|saldi|gratis verzending)(?!\p{L})/iu;

const MONTHS = ["jan|januar|ian", "feb|fév|fev", "mar|mär|märz|maer|mrz", "apr|avr|abr", "may|mai|mag|mayo|maj", "jun|juin|giu|iun", "jul|juil|lug|iul", "aug|août|aou|ago", "sep|sept|set", "oct|okt|ott", "nov|noi", "dec|dez|déc|dic|gen(?=naio)"];
const MONTH = String.raw`(?<!\p{L})(?:${MONTHS.map((m, i) => `(?<m${i + 1}>${m})`).join("|")}|(?<m13>gen|ene))\p{L}{0,7}\.?`;
const DAY = String.raw`(?<!\d)(?<d>0?[1-9]|[12]\d|3[01])(?:st|nd|rd|th|er|º|\.)?`;
const YEAR = String.raw`(?:,?\s?(?<y>20\d\d))?`;
const DATES = [
  new RegExp(String.raw`(?<y>20\d\d)-(?<n>0[1-9]|1[0-2])-(?<d>0[1-9]|[12]\d|3[01])`, "gu"),
  new RegExp(String.raw`${DAY}\s?(?:of |de )?${MONTH}${YEAR}`, "giu"),
  new RegExp(String.raw`${MONTH}\s(?<d>0?[1-9]|[12]\d|3[01])(?:st|nd|rd|th)?(?!\d)${YEAR}`, "giu"),
  // The day comes first in most countries. A second number above 12 tells the other order.
  /(?<!\d)(?<d>\d{1,2})[./](?<n>\d{1,2})[./]?(?<y>20\d\d|\d\d(?!\d))?(?![\d%])/gu,
];
const pad = (n: number) => String(n).padStart(2, "0");

/** The dates in a line. Without a year, the next one that makes sense. `today` is written like 2026-12-28. */
export function datesIn(line: string, today: string): { date: string; from: number; to: number }[] {
  const text = line.slice(0, LONGEST);
  const found: { date: string; from: number; to: number }[] = [];
  for (const [i, pattern] of DATES.entries()) {
    for (const m of text.matchAll(pattern)) {
      const g = m.groups!;
      let day = Number(g.d), month = g.n ? Number(g.n) : MONTHS.findIndex((_, k) => g[`m${k + 1}`] !== undefined) + 1 || 1;
      if (month > 12 && day <= 12) [day, month] = [month, day];
      // 6.50 is a price and 24/7 are opening hours.
      if (month < 1 || month > 12 || day < 1 || day > 31 || (i === 3 && !g.y && !/[./]$/.test(m[0]) && !/\/\d/.test(m[0])) || (day === 24 && month === 7 && i === 3 && !g.y)) continue;
      if (found.some((f) => m.index < f.to && m.index + m[0].length > f.from)) continue;
      const year = g.y ? (g.y.length === 2 ? 2000 + Number(g.y) : Number(g.y)) : null;
      const at = (y: number) => `${y}-${pad(month)}-${pad(day)}`;
      const now = Number(today.slice(0, 4));
      const near = Date.parse(at(now)) < Date.parse(today) - 60 * 86_400_000 ? now + 1 : now;
      const date = at(year ?? near);
      if (Number.isFinite(Date.parse(date)) && new Date(date).getUTCDate() === day) found.push({ date, from: m.index, to: m.index + m[0].length });
    }
  }
  return found.sort((a, b) => a.from - b.from);
}
const ENDS = /(?:until|till|til|ends?(?: on)?|ending|by|before|through|valid (?:to|until|through)|expires?(?: on)?|bis(?: zum| einschließlich)?|endet am|gültig bis(?: zum)?|până (?:la|pe|în|pe data de)|pana (?:la|pe|in|pe data de)|valabil[ăa]? până (?:la|pe)|expiră (?:la|pe)|jusqu'au|jusqu’au|avant le|hasta(?: el)?|fino al|entro il|t\/m|tot(?: en met)?|do|-|–|—|to|and)\s*(?:the |\p{L}+day,? |\p{L}+tag,? |de )?$/iu;
const STARTS = /(?:from|starting(?: on)?|starts?(?: on)?|begins?(?: on)?|as of|between|ab(?: dem)?|vom|von|zwischen|de la|din|începând (?:cu|din)|du|à partir du|dès le|desde(?: el)?|dal|a partire dal|vanaf|od)\s*(?:the |\p{L}+day,? |\p{L}+tag,? )?$/iu;

export function readOffers(all: string[], today: string, most = 30): Offer[] {
  const found = new Map<string, Offer>();
  for (const raw of all) {
    const line = raw.slice(0, LONGEST).trim();
    // A menu entry such as "Sale" says nothing, and a long story only mentions an offer.
    if (line.length < 8 || line.length > 170 || /\?$/.test(line) || wordsOf(line).filter((w) => /\p{L}/u.test(w)).length < 2 || !(PERCENT.test(line) || SAVE.test(line) || DEAL.test(line))) continue;
    const dates = datesIn(line, today);
    let ends = dates.find((d) => ENDS.test(line.slice(Math.max(0, d.from - 40), d.from)))?.date ?? null;
    const starts = dates.find((d) => d.date !== ends && STARTS.test(line.slice(Math.max(0, d.from - 40), d.from)))?.date ?? null;
    // "1 to 31 January" and "vom 1. bis 31. Januar": the first number has no month of its own.
    if (starts && ends && ends < starts) ends = null;
    const key = wordsOf(line).join(" ");
    if (!found.has(key)) found.set(key, { text: line, starts, ends });
    if (found.size >= most) break;
  }
  return [...found.values()];
}
export const offerKey = (o: Pick<Offer, "text">): string => wordsOf(o.text).join(" ").slice(0, 240);

/** A line that tells a price or an offer. The other lines of a page are only words. */
export const saysMoney = (line: string): boolean => moneyIn(line).length > 0 || PERCENT.test(line) || SAVE.test(line) || DEAL.test(line);
