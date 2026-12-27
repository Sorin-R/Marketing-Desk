import { hasXLink, textProblems } from "../shared/limits.ts";
import { markLinks } from "../shared/links.ts";
import type { Limits } from "../shared/types.ts";
import { type Ctx, getSettings } from "./context.ts";
import { findNetwork } from "./networks.ts";

/** Nobody can press a link in the text there, or the post itself stands on the business's own website. */
const WITHOUT = new Set(["instagram", "instagram-personal", "tiktok", "wordpress"]);

/** The text of a post with a mark in its links to the own website. null: nothing gets a mark, and the text goes out as it is. */
export function markedText(ctx: Ctx, post: number, t: { network: string; title: string; text: string; media: number }, limits: Limits | null): string | null {
  const { sites } = getSettings(ctx);
  // X takes much more money for a post with a link. An address that is no link there must not become one.
  if (!sites.length || WITHOUT.has(t.network) || (t.network === "x" && !hasXLink(t.text))) return null;
  const marked = markLinks(t.text, sites, { source: t.network.replace(/[^\w-]/g, "-"), medium: t.network === "email" ? "email" : "social", campaign: `post-${post}` });
  if (marked === t.text) return null;
  // A mark is useful, but no reason to refuse a post that fits without it.
  const wrong = (text: string) => (limits ? textProblems("", limits, { title: t.title, text }, t.media).length : Number(text.length > (findNetwork(ctx, t.network)?.limit ?? Infinity)));
  return wrong(marked) > wrong(t.text) ? null : marked;
}

/** The same for an address that stands beside the text, such as the one behind a button. */
export const markedLink = (ctx: Ctx, post: number, network: string, url: string): string =>
  WITHOUT.has(network) ? url : markLinks(url, getSettings(ctx).sites, { source: network.replace(/[^\w-]/g, "-"), medium: "social", campaign: `post-${post}` });

/** The same for an email to contacts. */
export const markedLetter = (ctx: Ctx, id: number, text: string): string => markLinks(text, getSettings(ctx).sites, { source: "email", medium: "email", campaign: `email-${id}` });
