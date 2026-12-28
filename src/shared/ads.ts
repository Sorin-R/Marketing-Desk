/** Ads on Facebook and Instagram, from the library that Meta opens to everybody. */

/** An ad that runs for so many days probably brings customers. Nobody pays that long for nothing. */
export const LONG_RUN = 60;

/** One ad, or several versions with the same words. */
export interface AdView {
  id: number; competitorId: number; competitor: string; title: string; text: string;
  /** Such as "Facebook" and "Instagram". */
  where: string[];
  startedAt: number;
  /** null: it still runs. */
  endedAt: number | null;
  days: number;
  versions: number;
  /** The ad in Meta's library, open to everybody. */
  url: string;
}
/** A page that runs ads. The owner says which one belongs to the competitor. */
export interface AdPage { id: string; name: string; ads: number; sample: string }
/** endsAt: Meta's keys end after about 60 days. */
export interface AdLibrary { connected: boolean; since: number | null; endsAt: number | null; problem: string | null }
export interface AdsOfOne { library: AdLibrary; page: { id: string; name: string } | null; readAt: number | null; note: string | null; running: AdView[]; ended: AdView[] }
export interface AdsView {
  library: AdLibrary;
  /** Of all competitors, the longest first. */
  longest: AdView[];
  /** How many run now, for each competitor whose page is known. */
  rivals: { id: number; name: string; running: number; page: string; note: string | null; readAt: number | null }[];
  /** Competitors whose page nobody has chosen yet. */
  open: { id: number; name: string }[];
}

export const adAddress = (ad: string): string => `https://www.facebook.com/ads/library/?${new URLSearchParams({ id: ad })}`;
export const adsOfPage = (page: string): string => `https://www.facebook.com/ads/library/?${new URLSearchParams({ active_status: "active", ad_type: "all", country: "ALL", search_type: "page", view_all_page_id: page })}`;

/** The number of a page, from the address of its ads in Meta's library or typed as it is. */
export function pageIn(text: string): string | null {
  const t = text.trim();
  if (/^\d{5,20}$/.test(t)) return t;
  const full = /^https?:\/\//i.test(t) ? t : `https://${t}`;
  if (!URL.canParse(full)) return null;
  const url = new URL(full);
  if (!/(^|\.)facebook\.com$/.test(url.hostname)) return null;
  const id = url.searchParams.get("view_all_page_id") ?? (url.pathname === "/profile.php" ? url.searchParams.get("id") : null);
  return id && /^\d{5,20}$/.test(id) ? id : null;
}
