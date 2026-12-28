/** One page about each competitor: who they are, and what to say when a customer compares. Shared by the server and the web interface. */

/** Where a fact comes from, and when the app or the owner saw it. */
export interface CardSource { name: string; url: string | null; at: number }
export interface CardFact { text: string; source: CardSource }
/** What a customer may say, and an answer that is fair and true. */
export interface CardReply { says: string; answer: string }

/** What an AI wrote from the sources. The app has looked up every fact in its source, word for word. */
export interface CardText {
  who: CardFact | null;
  promise: CardFact | null;
  sells: CardFact[];
  strong: CardFact[];
  weak: CardFact[];
  replies: CardReply[];
}

/** A product of theirs with the own one beside it. */
export interface Beside { name: string; price: string; own: string; ownPrice: string; /** 0.1: theirs costs ten percent more. */ gap: number | null; at: number; url: string }
export interface CardChannel { name: string; url: string; followers: number | null; perWeek: number | null; usual: number | null; at: number }

/** The part that the app counts itself. It is always as new as the last look, and costs nothing. */
export interface CardView {
  competitorId: number; name: string; site: string; about: string;
  text: CardText | null;
  /** When the text was written, and for how many dollars. null: the price is not known. */
  at: number | null; cost: number | null;
  /** What the app has seen since then. */
  since: { title: string; at: number; url: string | null }[];
  /** What the owner knows about them. */
  note: string; noteAt: number | null;
  /** Their products with a price that the app knows. */
  priced: number;
  beside: Beside[];
  cheaper: number; same: number; dearer: number;
  offers: { text: string; ends: string | null; since: number; url: string }[];
  channels: CardChannel[];
  lastPost: number | null;
  problem: string | null;
}
/** The own business, for the first line of the table. */
export interface OwnCard { name: string; promise: string; products: number; channels: CardChannel[] }
export interface CardsView {
  own: OwnCard;
  cards: CardView[];
  /** The one that is being written, and how many wait behind it. */
  working: { id: number; stage: string; waiting: number } | null;
  hasAi: boolean;
  /** The app writes a card anew by itself when something has changed. That belongs to the daily look of the AI, in Settings. */
  auto: boolean;
  /** Dollars for one card, from and to. null: a subscription, or the price is not known. */
  rough: [number, number] | null;
}

export const NO_CARD: CardText = { who: null, promise: null, sells: [], strong: [], weak: [], replies: [] };
export const MOST_CARD_NOTE = 2_000;

/** Several products that both sell. Those that cannot be compared do not count. */
export function countBeside(list: { gap: number | null }[]): { cheaper: number; same: number; dearer: number } {
  const n = { cheaper: 0, same: 0, dearer: 0 };
  for (const { gap } of list) if (gap !== null) n[gap <= -0.005 ? "cheaper" : gap >= 0.005 ? "dearer" : "same"]++;
  return n;
}

/** "Cheaper than you: 1 of 3" in the words of the screen. */
export function besideInWords(c: Pick<CardView, "cheaper" | "same" | "dearer">): string {
  const all = c.cheaper + c.same + c.dearer;
  if (!all) return "";
  return [c.cheaper && `${c.cheaper} cheaper there`, c.dearer && `${c.dearer} cheaper with you`, c.same && `${c.same} the same`].filter(Boolean).join(", ");
}
