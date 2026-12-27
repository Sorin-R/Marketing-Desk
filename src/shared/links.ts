/**
 * Links to the business's own website get a small mark: utm_source, utm_medium and utm_campaign. Visitor counters such
 * as Google Analytics understand it, and then show which post or email somebody came from. Links to others stay as they are.
 */
export interface Mark {
  /** The network, for example "facebook". */
  source: string;
  medium: "social" | "email";
  /** Only a number, "post-12". Words from a title or a plan would become public in the address. */
  campaign: string;
}

/** With or without https in front. Never a part of an email address, and never the end of a longer address. */
const ADDRESS = /(?<![\p{L}\p{N}@._/=&?#%+-])(?:https?:\/\/)?(?:[\p{L}\p{N}][\p{L}\p{N}-]{0,62}\.)+\p{L}[\p{L}\p{N}-]{1,62}(?::\d{2,5})?(?![\p{L}\p{N}@-]|\.[\p{L}\p{N}])(?:[/?#][^\s<>"()]*(?:\([^\s<>"()]*\)[^\s<>"()]*)*)?/giu;
/** What stands behind a link in a sentence. */
const END = /[.,;:!?\]}'”’»…*_]+$/;
const MARK = /[?&]utm_source=[\w-]+&utm_medium=(?:social|email)&utm_campaign=(?:post|email)-\d+(?=$|#)/;

/** "https://www.Shop.example/menu" becomes "shop.example". null: this is no website. */
export function siteOf(address: string): string | null {
  const text = address.trim();
  const url = /^https?:\/\//i.test(text) ? text : `https://${text}`;
  if (!text || /\s|@/.test(text) || !URL.canParse(url)) return null;
  const host = new URL(url).hostname.replace(/^www\./, "");
  return /^[a-z\d-]+(\.[a-z\d-]+)*\.[a-z][a-z\d-]+$/.test(host) ? host : null;
}

/** The web addresses in a text, as somebody would open them. "Node.js" is none, so only what starts with https:// or www. counts, and the own websites. */
export function linksIn(text: string, sites: string[]): string[] {
  const links = Array.from(text.matchAll(ADDRESS), (m) => m[0].replace(END, "")).flatMap((link) => {
    const site = siteOf(link);
    return /^https?:\/\//i.test(link) ? [link] : site && (/^www\./i.test(link) || sites.includes(site)) ? [`https://${link}`] : [];
  });
  return [...new Set(links)];
}

/** Puts the mark into every link to one of these websites, or to a part of it such as shop.example.com. */
export function markLinks(text: string, sites: string[], mark: Mark): string {
  if (!sites.length) return text;
  return text.replace(ADDRESS, (found) => {
    const link = found.replace(END, "");
    const site = siteOf(link);
    // Whoever marked a link by hand had a reason.
    if (!site || !sites.some((s) => site === s || site.endsWith(`.${s}`)) || /[?&]utm_/i.test(link)) return found;
    const [, base = "", place = ""] = /^([^#]*)(.*)$/.exec(link)!;
    // Without https in front, some networks would not see a link in it any more.
    const whole = /^https?:\/\//i.test(base) ? base : `https://${base}`;
    return `${whole}${whole.includes("?") ? "&" : "?"}utm_source=${mark.source}&utm_medium=${mark.medium}&utm_campaign=${mark.campaign}${place}${found.slice(link.length)}`;
  });
}

/** For readers: the address without our mark. */
export const withoutMark = (url: string): string => url.replace(MARK, "");
