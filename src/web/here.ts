const OF_BUSINESS = /^\/b\/([^/]+)(?=\/|$)/;
const LAST = "business";

/**
 * The business that this page belongs to. It never changes while the page is open. Another business is another page load,
 * so nothing of the first one is left in memory: no half-written answer, no list, and no request that ends in the wrong place.
 */
let business = OF_BUSINESS.exec(location.pathname)?.[1] ?? "";
export const here = (): string => business;

/** The address of a page of this business, for example /posts. */
export const address = (page: string, of = business): string => (of ? `/b/${of}${page}` : page);
/** The page without the business. */
export const page = (): string => (location.pathname.replace(OF_BUSINESS, "") || "/") + location.search;

/** These belong to the whole app. */
const SHARED = /^\/(state|auth|move|link|devices|businesses|wifi|update)(?=[/?]|$)/;
export const apiAddress = (path: string): string => (SHARED.test(path) ? `/api${path}` : `/api/b/${business}${path}`);

/** For an address without a business. A link to a page, such as /posts/7, is from the time when there was only the first one. */
export function settle(all: { id: string }[]): void {
  if (business || !all.length) return;
  const last = location.pathname === "/" ? all.find((b) => b.id === localStorage.getItem(LAST)) : undefined;
  business = (last ?? all[0]!).id;
  history.replaceState(history.state, "", address(location.pathname + location.search));
}
export const remember = (): void => localStorage.setItem(LAST, business);
