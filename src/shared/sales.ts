/** Which posts and channels bring customers. Shared by the server and the web interface. */

/** How somebody found the business. A social network can also have the post. */
export const FOUND = { channel: "A social network or newsletter", search: "Google or another search", website: "Our website", friend: "Somebody told them about us", other: "Another way" } as const;
export type FoundWay = keyof typeof FOUND;
export const FOUND_KEYS = Object.keys(FOUND) as [FoundWay, ...FoundWay[]];

export interface FoundInput {
  way: FoundWay;
  network: string | null;
  post: number | null;
  /** How the post began. It stays when the post is deleted in the app. Only sent back to keep it. */
  postName?: string | null;
}
export interface Found extends FoundInput {
  networkName: string | null;
  postName: string | null;
}

/** `amount` is in hundredths of the currency, so that sums are exact. */
export interface Purchase { id: number; day: string; amount: number | null }
/** More would hardly be a purchase, and most likely a typing mistake. */
export const MOST_MONEY = 1_000_000_000;
/** "1.250,50", "1,250.50" and "12,5" are read as people mean them, in hundredths. null: empty. undefined: this is no amount. */
export function readMoney(text: string): number | null | undefined {
  const t = text.replace(/[\s'’]/g, "").replace(/^\p{Sc}|\p{Sc}$/gu, "");
  if (!t) return null;
  const [, whole, thousands, point, rest = ""] = /^(\d{1,3}([.,])\d{3}(?:\2\d{3})*|\d+)(?:([.,])(\d{1,2}))?$/.exec(t) ?? [];
  if (!whole || (thousands && (thousands === point || whole.startsWith("0")))) return undefined;
  const cents = Number(whole.replace(/[.,]/g, "")) * 100 + Number(rest.padEnd(2, "0"));
  return cents <= MOST_MONEY * 100 ? cents : undefined;
}

/** What can be chosen in "How did they find you?". */
export interface Sources {
  networks: { id: string; name: string }[];
  posts: { id: number; network: string; name: string; local: string }[];
}
export interface SourcesPage extends Sources { currency: string }

export interface SalesRow {
  key: string;
  found: Found;
  /** For a post that this app published. */
  sentLocal: string | null;
  /** New in the contacts in this time. */
  people: number;
  /** Bought something in this time, new or not. */
  bought: number;
  /** null: nobody wrote down an amount. */
  amount: number | null;
}
export interface SalesView {
  days: number;
  currency: string;
  /** Links to these websites get a mark. Empty: no marks. */
  sites: string[];
  /** The website from the business profile, as a proposal. */
  proposal: string;
  people: number;
  bought: number;
  amount: number | null;
  /** New people of whom nobody noted how they found the business. */
  unknown: number;
  rows: SalesRow[];
}
export const SALES_PERIODS = [30, 90, 365] as const;

const BY_ZONE: [RegExp, string][] = [
  [/^Europe\/(London|Belfast|Jersey|Guernsey|Isle_of_Man)$/, "GBP"], [/^Europe\/Bucharest$/, "RON"], [/^Europe\/(Zurich|Vaduz)$/, "CHF"], [/^Europe\/Warsaw$/, "PLN"], [/^Europe\/Prague$/, "CZK"],
  [/^Europe\/Budapest$/, "HUF"], [/^Europe\/Stockholm$/, "SEK"], [/^Europe\/Oslo$/, "NOK"], [/^Europe\/Copenhagen$/, "DKK"], [/^Europe\/(Kyiv|Kiev)$/, "UAH"], [/^Europe\/Chisinau$/, "MDL"],
  [/^Europe\/Istanbul$/, "TRY"], [/^Europe\/Belgrade$/, "RSD"], [/^Europe\//, "EUR"], [/^Asia\/(Kolkata|Calcutta)$/, "INR"], [/^Asia\/Tokyo$/, "JPY"], [/^Asia\/Shanghai$/, "CNY"], [/^Australia\//, "AUD"],
  [/^Pacific\/Auckland$/, "NZD"], [/^America\/(Toronto|Vancouver|Edmonton|Winnipeg|Halifax|Montreal)$/, "CAD"], [/^America\/Sao_Paulo$/, "BRL"], [/^America\/Mexico_City$/, "MXN"],
];
/** A guess for the start. The owner can choose another one. */
export const currencyFor = (zone: string): string => BY_ZONE.find(([z]) => z.test(zone))?.[1] ?? "USD";
export const isCurrency = (code: string): boolean => Intl.supportedValuesOf("currency").includes(code);
