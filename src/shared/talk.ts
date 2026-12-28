/** Who is talked about: the own name and those of the competitors, on open networks and in the news. */

export const TALK_SOURCES = { bluesky: "Bluesky", mastodon: "Mastodon", news: "News" } as const;
export type TalkSource = keyof typeof TALK_SOURCES;
export const MOST_TALK_WORDS = 5, MOST_TALK_FEEDS = 20;
export const TALK_WEEKS = [5, 13, 52] as const;
/** After so many days only the numbers stay, not what people wrote. */
export const TALK_WORDS_STAY = 90;

/** who: 0 is the own business. */
export interface TalkRow {
  who: number; name: string; words: string[];
  /** The last seven days. */
  week: number;
  /** In a usual week, counted from up to four weeks before. null: the app does not watch long enough. */
  usual: number | null;
  /** In the last 28 days, and which part of all of them that is, in percent. */
  month: number; share: number | null;
  jump: boolean;
  /** One number for each week of the view, the oldest first. null: before the app began to look. */
  weeks: (number | null)[];
  /** The words are so common that much of what is found is about something else. */
  common: boolean;
}
export interface TalkMention { id: number; who: number; name: string; source: TalkSource; where: string; at: number; author: string; text: string; url: string | null }
export interface TalkFeed { id: number; url: string; name: string; readAt: number | null; note: string | null }
export interface TalkView {
  on: boolean; working: boolean; readAt: number | null; since: number | null;
  /** The first day of each week, the oldest first. */
  weeks: number[];
  rows: TalkRow[];
  mentions: TalkMention[];
  feeds: TalkFeed[];
  /** What the owner should know about a network, for example that a key is missing. */
  notes: { source: TalkSource; text: string; connect: boolean }[];
}

/** Small letters without accents and signs, with one space between two words. */
const plain = (text: string): string => ` ${text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/['’]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `;
/** #harboursoups, and the same in an address. */
export const asTag = (words: string): string => plain(words).replaceAll(" ", "");

/** Whether a text speaks of a name: the same words in the same order, or all of them written as one. */
export function speaksOf(text: string, words: string[]): boolean {
  // "Zoe's place" speaks of Zoe, and "Zoe's Cafe" can be a name itself. So both are read with and without the ending.
  const bare = (s: string) => plain(s.replace(/['’]s(?![\p{L}\p{N}])/giu, " ")), t = plain(text), b = bare(text);
  return words.some((w) => {
    const one = asTag(w);
    return one.length > 1 && (t.includes(plain(w)) || b.includes(bare(w)) || (one.length > 5 && (t.includes(` ${one} `) || b.includes(` ${one} `))));
  });
}
/** One short word is mostly an everyday word too. */
export const isCommon = (words: string[]): boolean => words.some((w) => { const p = plain(w).trim(); return !p.includes(" ") && p.length < 9; });

export const usually = (n: number): string => (n < 0.5 ? "almost never" : n < 1.5 ? "about once" : `about ${Math.round(n)} times`);
/** At least five, and three times as many as usual. Two instead of none says nothing. */
export const jumps = (week: number, usual: number | null): boolean => usual !== null && week >= 5 && week >= 3 * Math.max(1, usual);
