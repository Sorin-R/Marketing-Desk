/**
 * What the app notices about a post before the owner approves it. It only points something out. The owner decides.
 * Everything in this file works without an AI and without the internet.
 */
export type WarningKind = "fact" | "date" | "link" | "claim" | "gap";
export interface Warning {
  kind: WarningKind;
  /** The words in the post that this is about. */
  about: string;
  /** One sentence for the owner. */
  say: string;
}
export interface PostCheck {
  warnings: Warning[];
  /** Whether an AI compared the facts with the business profile. */
  facts: "done" | "off" | "no-ai" | "failed";
  /** Why it failed. */
  note: string | null;
}

const DAY = 86_400_000;
const ORDER: WarningKind[] = ["fact", "date", "link", "gap", "claim"];
/** More than this is not read any more. */
export const MOST = 8;

/** For comparing words: quotes, dashes and spaces look different in every program. */
export const plain = (s: string): string => s.toLowerCase().replace(/[‘’‚`´]/g, "'").replace(/[“”„«»]/g, '"').replace(/[‐-―−]/g, "-").replace(/\s+/g, " ").trim();

const tidy = (s: string) => s.trim().replace(/[.,;:!?]+$/, "");

/** The most important first, and every place in the post only once. */
export function arrangeWarnings(list: Warning[]): Warning[] {
  const kept: Warning[] = [];
  for (const w of list.toSorted((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind))) {
    const words = plain(w.about);
    const same = kept.some((k) => k.say === w.say || (words && plain(k.about) && (plain(k.about).includes(words) || words.includes(plain(k.about))) && (k.kind === w.kind || k.kind === "fact")));
    if (!same) kept.push(w);
  }
  return kept.slice(0, MOST);
}

/* Opening hours */

const HOURS = /(?<![\d:.])(\d{1,2})(?:[:.](\d\d))?\s?([ap])\.?m\b\.?\s*(?:-|–|—|to|until|till)\s*(\d{1,2})(?:[:.](\d\d))?\s?([ap])\.?m\b/gi;

/** "9:30 am to 5:30 am" is almost always a slip. A gym from 6 am to 10 pm and a bar from 6 pm to 2 am are not. */
export function oddHours(text: string): Warning[] {
  return Array.from(text.matchAll(HOURS)).flatMap((m) => {
    const at = (h: string, min: string | undefined, half: string) => (Number(h) % 12) * 60 + Number(min ?? 0) + (half.toLowerCase() === "p" ? 720 : 0);
    const minutes = at(m[4]!, m[5], m[6]!) - at(m[1]!, m[2], m[3]!) + 1440;
    // Over midnight, and longer than any normal evening.
    if (minutes <= 15 * 60 || minutes >= 1440) return [];
    return [{ kind: "fact" as const, about: m[0], say: `“${m[0]}” is ${Number((minutes / 60).toFixed(1))} hours long. Is “am” or “pm” right?` }];
  });
}

/* Dates */

/** Names as they stand in a date, for example "24 grudnia". A name that means different months in two languages is left out. */
const LANGUAGES = ["en", "de", "fr", "es", "it", "pt", "ro", "nl", "pl", "sv", "da", "nb"];
function names(part: "month" | "weekday", count: number): Map<string, number> {
  const found = new Map<string, number>();
  const unclear = new Set<string>();
  for (const language of LANGUAGES) {
    const f = new Intl.DateTimeFormat(language, { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
    for (let i = 0; i < count; i++) {
      // 4 January 1970 was a Sunday.
      const name = f.formatToParts(part === "month" ? Date.UTC(1970, i, 15) : Date.UTC(1970, 0, 4 + i)).find((p) => p.type === part)!.value.toLowerCase();
      if ((found.get(name) ?? i) !== i) unclear.add(name);
      found.set(name, i);
    }
  }
  for (const name of unclear) found.delete(name);
  return found;
}
const MONTHS = names("month", 12);
const WEEKDAYS = names("weekday", 7);
/** Short names only in English and only with a capital letter: "3 set menus" is no Italian September. */
const SHORT_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const SHORT_DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const either = (list: Iterable<string>) => [...list].sort((a, b) => b.length - a.length).map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
const MONTH = `(?:${either(MONTHS.keys())}|${either(SHORT_MONTHS)}|sept)`;
const WEEKDAY = `(?:(${either(WEEKDAYS.keys())}|${either(SHORT_DAYS)})\\.?,?\\s+(?:the\\s+|den\\s+|le\\s+|el\\s+|dia\\s+|día\\s+)?)?`;
const TO = "\\s*(?:-|–|—)\\s*";
const LETTER = "[\\p{L}\\p{N}]";
/** "Friday, 24 December 2026", "24.–26. Dezember", "24 de diciembre de 2026". */
const DAY_FIRST = new RegExp(`(?<!${LETTER}|[.:/-])${WEEKDAY}(\\d{1,2})(?:st|nd|rd|th|er|\\.|º|°)?(?:${TO}(\\d{1,2})(?:st|nd|rd|th|er|\\.|º|°)?)?\\s+(?:de\\s+|of\\s+)?(${MONTH})(?!${LETTER})\\.?(?:,?\\s+(?:de\\s+)?(\\d{4})(?!\\d))?`, "giu");
/** "Friday, December 24, 2026". */
const MONTH_FIRST = new RegExp(`(?<!${LETTER})${WEEKDAY}(${either([...MONTHS.keys()].slice(0, 12))}|${either(SHORT_MONTHS)}|sept)\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:${TO}(\\d{1,2})(?:st|nd|rd|th)?)?(?!\\d|[:.]\\d|\\s?[ap]\\.?m\\b|\\s?%)(?:,?\\s+(\\d{4})(?!\\d))?`, "giu");
const NUMBERS = /(?<![\d./-])(?:(\d{4})-(\d\d)-(\d\d)|(\d{1,2})([./])(\d{1,2})\5(\d{4}))(?![\d/-]|\.\d)/g;
const UNTIL = /(?:\b(?:until|till|by|ends?|ending|before|bis(?: zum)?|jusqu['’]au|hasta(?: el)?|fino al|até(?: ao?)?|t\/m|tot(?: en met)?|do|dnia)|până(?: la| pe| în)?)\s*$/iu;

interface Found { words: string; weekday: number | null; first: number; last: number; month: number; year: number | null; until: boolean }

function monthOf(name: string): number | null {
  const short = SHORT_MONTHS.indexOf(name.slice(0, 3));
  // "10 may be enough"
  if (name.toLowerCase() === "may") return name[0] === "M" ? 4 : null;
  return MONTHS.get(name.toLowerCase()) ?? (/^sept$/i.test(name) ? 8 : name.length === 3 && short >= 0 ? short : null);
}
const weekdayOf = (name: string | undefined): number | null => {
  if (!name) return null;
  const short = SHORT_DAYS.indexOf(name);
  return WEEKDAYS.get(name.toLowerCase()) ?? (short >= 0 ? short : null);
};

export function datesIn(text: string): Found[] {
  const found: Found[] = [];
  const add = (m: RegExpMatchArray, d: Omit<Found, "words" | "until">) => {
    const real = (day: number) => { const x = new Date(Date.UTC(d.year ?? 2024, d.month, day)); return x.getUTCMonth() === d.month && x.getUTCDate() === day; };
    if (d.month >= 0 && d.month < 12 && real(d.first) && real(d.last)) found.push({ ...d, words: tidy(m[0]), until: UNTIL.test(text.slice(Math.max(0, m.index! - 30), m.index)) });
  };
  for (const m of text.matchAll(DAY_FIRST)) {
    const month = monthOf(m[4]!);
    if (month !== null) add(m, { weekday: weekdayOf(m[1]), first: +m[2]!, last: +(m[3] ?? m[2]!), month, year: m[5] ? +m[5] : null });
  }
  for (const m of text.matchAll(MONTH_FIRST)) {
    const month = monthOf(m[2]!);
    if (month !== null) add(m, { weekday: weekdayOf(m[1]), first: +m[3]!, last: +(m[4] ?? m[3]!), month, year: m[5] ? +m[5] : null });
  }
  for (const m of text.matchAll(NUMBERS)) {
    if (m[1]) add(m, { weekday: null, first: +m[3]!, last: +m[3]!, month: +m[2]! - 1, year: +m[1] });
    else {
      const [a, b] = [+m[4]!, +m[6]!];
      // 03/04/2027 is in March or in April, depending on the country.
      const dayFirst = m[5] === "." || a > 12 || a === b;
      if (dayFirst || b > 12) add(m, { weekday: null, first: dayFirst ? a : b, last: dayFirst ? a : b, month: (dayFirst ? b : a) - 1, year: +m[7]! });
    }
  }
  return found;
}

const show = (utc: number) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", timeZone: "UTC" }).format(utc);
const dayName = (n: number) => new Intl.DateTimeFormat("en-GB", { weekday: "long", timeZone: "UTC" }).format(Date.UTC(1970, 0, 4 + n));

/** Dates that are over when the post goes out, and days of the week that do not belong to their date. `day` is "2026-12-24". */
export function wrongDates(text: string, day: string): Warning[] {
  const out = Date.parse(`${day}T00:00Z`);
  return datesIn(text).flatMap((d): Warning[] => {
    const at = (year: number, n: number) => Date.UTC(year, d.month, n);
    // Without a year, the nearest one is meant: in December, "5 January" is the next one.
    const near = new Date(out).getUTCFullYear();
    const year = d.year ?? [near - 1, near, near + 1].toSorted((a, b) => Math.abs(at(a, d.last) - out) - Math.abs(at(b, d.last) - out))[0]!;
    const ago = (out - at(year, d.last)) / DAY;
    if (d.weekday !== null && Math.abs(ago) < 200) {
      const right = new Date(at(year, d.first)).getUTCDay();
      if (right !== d.weekday) return [{ kind: "date", about: d.words, say: `“${d.words}”: ${show(at(year, d.first))} ${year} is a ${dayName(right)}, not a ${dayName(d.weekday)}.` }];
    }
    // Long ago is history, such as the year when a shop opened. An end that has passed is always worth a look.
    if (ago >= 1 && (ago <= 60 || (d.until && ago <= 400))) return [{ kind: "date", about: d.words, say: `“${d.words}” is already over when this post goes out on ${show(out)}.` }];
    return [];
  });
}

/* Words */

const GAPS = [
  /\{\{[^{}\n]{1,60}\}\}/g, /\blorem ipsum\b/gi, /\b(?:TODO|TBD|TBC)\b/g, /\bX{4,}\b/g,
  /\[[^\][\n]*\b(?:your|insert|add|name|link|url|website|date|time|price|phone|address|company|business|place|city|hier|einfügen|datum|preis|prix|fecha|precio|nombre|nome|prezzo|preț|nume)\b[^\][\n]*\](?!\()/giu,
  /\b(?:https?:\/\/)?(?:www\.)?(?:example\.(?:com|org|net)|your-?(?:web-?site|domain|company|business|shop|link)\.\w{2,})\S*/gi,
];
/** Places that somebody wanted to fill in later. */
export const unfinished = (text: string): Warning[] => GAPS.flatMap((g) => Array.from(text.matchAll(g), (m) => ({ kind: "gap" as const, about: tidy(m[0]), say: `“${tidy(m[0]).slice(0, 60)}” looks as if something still has to be filled in.` })));

const CLAIMS = [
  // The best, the cheapest … of a whole place. "The best way to start the day" is no claim.
  /\b[Tt]he\s+(?:very\s+)?(?:best|cheapest|fastest|finest|biggest|largest|leading|safest)\s(?!ways?\b|times?\b|moments?\b|thing\b|part\b)[^.!?\n]{0,50}?\bin\s+(?:the\s+(?:world|country|city|area|uk|us|usa|eu)|town|[A-Z]\p{L}+)/gu,
  /\b(?:number one|no\.? ?1|nr\.? ?1|n[°º] ?1)\b(?!\d)|#1\b(?!\d)/gi,
  /\b(?:the\s+)?(?:cheapest|lowest)\s+prices?\b/gi,
  /\b(?:guaranteed|garantiert|garantizad[oa]s?|garantit[oai]|garantid[oa]s?|garantat[eăi]?)\b/giu, /\bwe guarantee\b/gi,
  /\b(?:risk[- ]free|no risk|risikofrei|ohne risiko|sans risque|sin riesgos?|senza rischi|sem riscos?)\b|fără risc/giu,
  /\b100 ?% (?:safe|secure|effective|success\w*|guaranteed|sicher|sûr|seguro|sicuro|sigur)/giu,
  /\b(?:miracle (?:cure|product)|cures?\s+(?:cancer|diabetes|depression|anxiety|pain|acne|covid)\b)/gi,
];
/** Strong words that need a proof in many countries. What stands in the business profile, the owner has said already. */
export function strongClaims(text: string, profile: string): Warning[] {
  const known = plain(profile);
  return CLAIMS.flatMap((c) => Array.from(text.matchAll(c), (m) => m[0].trim())).filter((words) => !known.includes(plain(words)))
    .map((words) => ({ kind: "claim", about: words, say: `“${words}” is a strong claim. Use it only if you can prove it.` }));
}

/** All of this for one text. `day` is when it goes out, in the time zone of the business. */
export const looksWrong = (text: string, day: string, profile: string): Warning[] => [...oddHours(text), ...wrongDates(text, day), ...unfinished(text), ...strongClaims(text, profile)];

/** For Telegram, where a message is only text. */
export function checkText(c: PostCheck): string {
  const missing = c.facts === "failed" ? `The facts were not checked this time. ${c.note ?? ""}`.trim() : "";
  return [c.warnings.length > 0 && `⚠️ Please check this first:\n${c.warnings.map((w) => `• ${w.say}`).join("\n")}`, missing].filter(Boolean).join("\n\n");
}
