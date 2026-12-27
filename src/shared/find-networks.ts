import { BEST, type Network, TYPES, USES, WORLDWIDE } from "./networks.ts";

/** Parts of the world, so that a search or a filter for Europe finds its countries. A test makes sure that no country is forgotten. */
export const AREAS: Record<string, string[]> = {
  Africa: ["Africa (several countries)", "Nigeria"],
  Asia: ["Azerbaijan", "Bangladesh", "China", "Hong Kong", "India", "Indonesia", "Iran", "Japan", "Malaysia", "Singapore", "South Korea", "Southeast Asia (several countries)", "Taiwan", "Thailand", "Turkey", "Vietnam"],
  Europe: ["Albania", "Azerbaijan", "Czech Republic", "Finland", "France", "Germany", "Latvia", "Luxembourg", "Poland", "Portugal", "Romania", "Russia", "Spain", "Sweden", "Turkey", "United Kingdom"],
  "Latin America": ["Brazil", "Chile", "Latin America (several countries)", "Peru"],
  "Middle East": ["Iran", "Turkey"],
};
const areasOf = (country: string) => Object.keys(AREAS).filter((a) => AREAS[a]!.includes(country));

/** Other words that people type for a country, when they do not start like its name. */
const COUNTRY_WORDS: Record<string, string> = {
  [WORLDWIDE]: "Global", China: "Chinese", "Czech Republic": "Czechia", Finland: "Finnish", France: "French", "Hong Kong": "Hongkong", Japan: "Japanese", "Latin America (several countries)": "South America", Poland: "Polish",
  Portugal: "Portuguese", "South Korea": "Korean", Spain: "Spanish", Sweden: "Swedish", Taiwan: "Taiwanese", Turkey: "Türkiye Turkish", "United Kingdom": "UK Britain British England English", Vietnam: "Viet Nam Vietnamese",
};

/** Everyday words for a theme. */
const THEME_WORDS: Record<string, string> = {
  "Anime and manga": "Comics", "Books and writing": "Reading authors stories literature", "Business and careers": "Jobs professional B2B", Cars: "Autos motor vehicles", "Creators and courses": "School education learning teaching coaching", "Crypto and Web3": "Bitcoin blockchain", Events: "Concerts meetings",
  "Film and TV": "Movies cinema series", "Finding local businesses": "Maps reviews restaurants", Entertainment: "Fun", Games: "Gaming", "Good causes": "Charity nonprofit", Humour: "Humor memes funny", "Knitting and crochet": "Crafts handmade DIY", "Knowledge and questions": "Education learning answers help", Lifestyle: "Fashion beauty home",
  "Music and audio": "Songs podcasts", "Neighbourhood and city": "Neighbors", Photography: "Photos camera", Recipes: "Food cooking", "Science and research": "University academic education", Shopping: "Ecommerce sell stores marketplaces", "Sports and fitness": "Running cycling gym",
  Startups: "Founders investors", Students: "School college university campus education", Technology: "Programming coding developers software IT", Travel: "Hotels restaurants tourism",
};

/** Old, short and local names. */
const NAMES: Record<string, string> = {
  "apple-business": "Apple Maps", ameba: "アメブロ Ameblo", avito: "Авито", baijiahao: "百家号 Baidu", bilibili: "哔哩哔哩", "china-work": "企业微信 钉钉 飞书 Lark", douban: "豆瓣", douyin: "抖音", dzen: "Дзен Yandex Zen", email: "Newsletter Mailing",
  "email-services": "Newsletter Mailing", eksi: "Eksi Sozluk", facebook: "FB Meta", "facebook-groups": "FB Meta", farcaster: "Warpcast", "google-business": "Google Maps", habr: "Хабр", hatena: "はてな", instagram: "IG Insta Meta", "instagram-personal": "IG Insta",
  "kakao-channel": "카카오톡 KakaoTalk", kakaostory: "카카오스토리", kuaishou: "快手", "naver-blog": "네이버 블로그", "naver-cafe": "네이버 카페", niconico: "ニコニコ", ok: "Odnoklassniki Одноклассники", pikabu: "Пикабу", "qq-channels": "腾讯频道 Tencent", qzone: "QQ空间 Tencent",
  sms: "Text messages", telegram: "Телеграм", tieba: "贴吧 Baidu", tistory: "티스토리", toutiao: "今日头条", vk: "VKontakte ВКонтакте", wechat: "微信 Weixin", "wechat-channels": "视频号 Weixin", weibo: "微博", x: "Twitter", xiaohongshu: "小红书 RedNote", youtube: "YT", zhihu: "知乎",
};

const LETTERS: Record<string, string> = { ı: "i", ł: "l", ø: "o", đ: "d", ß: "ss" };
/** Small letters without accents, so that "sozluk" finds "Sözlük". */
const wordsOf = (text: string): string[] => text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/[ıłøđß]/g, (c) => LETTERS[c]!).split(/[^\p{L}\p{N}]+/u).filter(Boolean);

interface Entry { name: string[]; place: string[]; facts: string[] }
const known = new WeakMap<Network, Entry>();
function entry(n: Network): Entry {
  let e = known.get(n);
  if (!e) {
    // "Dev.to" is also found as "devto", and "LINE VOOM" as "linevoom".
    const name = [n.name, n.id, NAMES[n.id] ?? ""].flatMap(wordsOf).concat(wordsOf(n.name.replace(/ \(.*/, "")).join(""));
    const place = [n.country, COUNTRY_WORDS[n.country] ?? "", ...areasOf(n.country)].flatMap(wordsOf);
    const facts = [n.theme, THEME_WORDS[n.theme] ?? "", ...TYPES[n.type], ...n.uses.map((u) => USES[u])].flatMap(wordsOf);
    known.set(n, (e = { name, place, facts }));
  }
  return e;
}

/** A name and a country may be begun, and a name is also found by its middle: "book" finds Facebook. Facts need more letters: "art" is not "articles". */
const fits = (n: Network, word: string) => {
  const { name, place, facts } = entry(n);
  return name.some((w) => w.startsWith(word) || (word.length > 3 && w.includes(word))) || place.some((w) => w.startsWith(word)) || facts.some((w) => w.startsWith(word) && (word.length > 3 || w.length - word.length < 2));
};
const begins = (n: Network, word: string) => entry(n).facts.some((w) => w.startsWith(word));

/** How many letters are wrong, missing, extra or swapped. Stops counting above the limit. */
function mistakes(a: string, b: string, limit: number): number {
  if (Math.abs(a.length - b.length) > limit) return limit + 1;
  const rows = [Array.from({ length: b.length + 1 }, (_, j) => j)];
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      const same = a[i - 1] === b[j - 1] ? 0 : 1;
      row[j] = Math.min(rows[i - 1]![j]! + 1, row[j - 1]! + 1, rows[i - 1]![j - 1]! + same);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) row[j] = Math.min(row[j]!, rows[i - 2]![j - 2]! + 1);
    }
    rows.push(row);
  }
  return rows[a.length]![b.length]!;
}

/** Words that say nothing, unless nothing else was typed yet. */
const SMALL = new Set(["a", "and", "for", "in", "of", "on", "or", "the", "to", "with", "network", "networks", "platform", "platforms", "site", "sites", "website", "websites"]);
const asked = (list: Network[], text: string): string[] => {
  const all = text.split(/\s+/).flatMap((typed) => {
    // "dev.to" is one name, "cars/food" is two words.
    const words = wordsOf(typed), joined = words.join("");
    return words.length > 1 && list.some((n) => entry(n).name.includes(joined)) ? [joined] : words;
  });
  const real = all.filter((w) => !SMALL.has(w));
  return real.length ? real : all;
};

/** The networks that one word finds: as typed, else as the beginning of any fact, else without a plural s, else with a small typing mistake. */
function byWord(list: Network[], word: string): { found: Set<Network>; guessed: boolean } {
  for (const w of word.length > 3 && word.endsWith("s") ? [word, word.slice(0, -1)] : [word]) {
    for (const test of [fits, begins]) {
      const found = list.filter((n) => test(n, w));
      if (found.length) return { found: new Set(found), guessed: false };
    }
  }
  const limit = word.length > 7 ? 2 : word.length > 4 ? 1 : 0;
  const close = (w: string) => w.length > 3 && mistakes(word, w, limit) <= limit;
  const found = limit ? list.filter((n) => Object.values(entry(n)).some((words: string[]) => words.some(close))) : [];
  return { found: new Set(found), guessed: found.length > 0 };
}

/** Networks that fit every word. guessed: only a small typing mistake led to them. */
export function searchNetworks(list: Network[], text: string): { found: Network[]; guessed: boolean } {
  const words = asked(list, text).map((w) => byWord(list, w));
  const found = list.filter((n) => words.every((w) => w.found.has(n)));
  return { found, guessed: found.length > 0 && words.some((w) => w.guessed) };
}

/** Networks that fit at least one word, the best first. For the assistant, which asks in whole phrases. */
export function suggestNetworks(list: Network[], text: string): Network[] {
  const words = asked(list, text).map((w) => byWord(list, w).found);
  const points = new Map(list.map((n) => [n, words.filter((w) => w.has(n)).length]));
  return list.filter((n) => points.get(n)! > 0).sort((a, b) => points.get(b)! - points.get(a)!);
}

export const FILTERS = ["use", "theme", "country", "type", "best", "how"] as const;
export type Filter = (typeof FILTERS)[number];
/** An empty text means that the filter is not used. */
export type Wanted = Record<"q" | Filter, string>;
export const NOTHING: Wanted = { q: "", use: "", theme: "", country: "", type: "", best: "", how: "" };

/** ways: how a post gets there. Only the app knows it, because it depends on the connected accounts and on Settings. */
export type Ways = (n: Network) => string[];
const values = (n: Network, ways: Ways): Record<Filter, string[]> => ({ use: n.uses, theme: [n.theme], country: [n.country, ...areasOf(n.country)], type: [n.type], best: n.best, how: ways(n) });

/** counts: how many networks each choice of a filter would show, together with the search and all other filters. */
export function filterNetworks(list: Network[], wanted: Wanted, ways: Ways = () => []): { found: Network[]; guessed: boolean; counts: Record<Filter, Map<string, number>> } {
  const { found, guessed } = searchNetworks(list, wanted.q);
  const counts = Object.fromEntries(FILTERS.map((f) => [f, new Map<string, number>()])) as Record<Filter, Map<string, number>>;
  const kept = found.filter((n) => {
    const has = values(n, ways);
    const missed = FILTERS.filter((f) => wanted[f] && !has[f].includes(wanted[f]));
    for (const f of FILTERS) if (missed.every((m) => m === f)) for (const v of has[f]) counts[f].set(v, (counts[f].get(v) ?? 0) + 1);
    return !missed.length;
  });
  return { found: kept, guessed, counts };
}

export const bestFor = (n: Network): string[] => n.best.map((b) => BEST[b]);
