import { decode } from "./page.ts";

/*
 * What programs may read on a website, and its news. Both files come from strangers, so everything here goes through
 * them once, from the start to the end, and has a limit.
 */

/** The name in robots.txt under which a website can turn this app away. The page reader sends it with every visit. */
export const ROBOT = "marketingdesk";

interface Rule { allow: boolean; path: string }
const normal = (path: string): string => { try { return decodeURI(path); } catch { return path; } };

/** `*` stands for anything, and `$` at the end for the end of the address. Without a pattern library, so that no rule can take long. */
function matches(rule: string, path: string): boolean {
  const end = rule.endsWith("$");
  const parts = (end ? rule.slice(0, -1) : rule).split("*");
  if (!path.startsWith(parts[0]!)) return false;
  let at = parts[0]!.length;
  if (parts.length === 1) return !end || at === path.length;
  for (const part of parts.slice(1, -1)) {
    const found = path.indexOf(part, at);
    if (found < 0) return false;
    at = found + part.length;
  }
  const last = parts.at(-1)!;
  return end ? path.length - last.length >= at && path.endsWith(last) : path.indexOf(last, at) >= 0;
}

/** Where a robots.txt says that the list of all pages is. */
export const sitemapsIn = (text: string): string[] =>
  text.slice(0, 500_000).split(/\r\n|\r|\n/).flatMap((l) => { const at = l.indexOf(":"); return at > 0 && l.slice(0, at).trim().toLowerCase() === "sitemap" && URL.canParse(l.slice(at + 1).trim()) ? [l.slice(at + 1).trim()] : []; }).slice(0, 20);

/** Reads a robots.txt as the standard (RFC 9309) says. The answer tells whether the app may open a path of that website. */
export function robots(text: string): (path: string) => boolean {
  const mine: Rule[] = [], others: Rule[] = [];
  let named = false, agents: string[] = [], inRules = false;
  for (const raw of text.slice(0, 500_000).split(/\r\n|\r|\n/)) {
    const line = raw.split("#", 1)[0]!;
    const colon = line.indexOf(":");
    if (colon < 0) continue;
    const key = line.slice(0, colon).trim().toLowerCase(), value = line.slice(colon + 1).trim();
    if (key === "user-agent") {
      if (inRules) { agents = []; inRules = false; }
      agents.push(value.toLowerCase());
      if (value.toLowerCase() === ROBOT) named = true;
    } else if (key === "allow" || key === "disallow") {
      inRules = true;
      // An empty rule forbids nothing.
      if (!value) continue;
      const rule = { allow: key === "allow", path: normal(value) };
      if (agents.includes(ROBOT)) mine.push(rule);
      else if (agents.includes("*")) others.push(rule);
    }
  }
  const rules = (named ? mine : others).slice(0, 5_000);
  return (path) => {
    const p = normal(path);
    let best: Rule | null = null;
    // The longest rule counts, and between two equal ones the friendly one.
    for (const r of rules) if ((!best || r.path.length > best.path.length || (r.path.length === best.path.length && r.allow)) && matches(r.path, p)) best = r;
    return best?.allow ?? true;
  };
}

export interface News { id: string; title: string; text: string; url: string | null; at: number }

/** The inside of the first `<name>` in a piece. */
function inside(xml: string, lower: string, ...names: string[]): string {
  for (const name of names) {
    for (let from = 0; ; ) {
      const open = lower.indexOf(`<${name}`, from);
      if (open < 0) break;
      from = open + 1;
      if (!/[\s>]/.test(lower[open + name.length + 1] ?? "")) continue;
      const start = lower.indexOf(">", open) + 1;
      const end = start ? lower.indexOf(`</${name}`, start) : -1;
      if (end >= 0) return xml.slice(start, end).trim();
      break;
    }
  }
  return "";
}
const CDATA = "<![CDATA[";
function plain(value: string): string {
  // A text between these marks is one that has its own tags. Without them, the tags are written as signs.
  const html = value.startsWith(CDATA) ? value.slice(CDATA.length, value.lastIndexOf("]]>") < 0 ? undefined : value.lastIndexOf("]]>")) : decode(value);
  let out = "";
  for (let at = 0; at < html.length; ) {
    const open = html.indexOf("<", at);
    if (open < 0) { out += html.slice(at); break; }
    const close = html.indexOf(">", open);
    out += `${html.slice(at, open)}${close < 0 ? "" : " "}`;
    if (close < 0) break;
    at = close + 1;
  }
  return decode(out).replace(/\s+/g, " ").trim();
}

/** Reads the news of a website, in either of the two usual forms (RSS and Atom). null: it is something else. */
export function readFeed(text: string, address: string, most = 30): News[] | null {
  // The only letter that becomes longer as a small one. All places in the two texts must be the same.
  const xml = text.replaceAll("İ", "I"), lower = xml.toLowerCase();
  const head = lower.slice(0, 2_000);
  const tag = /<(rss|rdf:rdf)[\s>]/.test(head) ? "item" : /<feed[\s>]/.test(head) ? "entry" : null;
  if (!tag) return null;
  const found: News[] = [];
  for (let from = 0; found.length < most; ) {
    const open = lower.indexOf(`<${tag}`, from);
    if (open < 0) break;
    from = open + tag.length + 1;
    // <items> is not <item>.
    if (!/[\s>]/.test(lower[from] ?? "")) continue;
    const end = lower.indexOf(`</${tag}>`, from);
    if (end < 0) break;
    const part = xml.slice(open, end), low = lower.slice(open, end);
    from = end;
    const get = (...names: string[]) => inside(part, low, ...names);
    let link = tag === "item" ? plain(get("link")) : "";
    for (let at = low.indexOf("<link"); !link && at >= 0; at = low.indexOf("<link", at + 5)) {
      // Only a short way is searched for the end, or a broken file with many of them would take long.
      const near = part.slice(at, at + 2_000), whole = near.slice(0, near.indexOf(">") + 1);
      if (!/\srel=["']?(?!alternate)/i.test(whole)) link = decode(/\shref=["']([^"']*)["']/i.exec(whole)?.[1] ?? "");
    }
    const at = Date.parse(plain(get("pubdate", "published", "dc:date", "updated")));
    const title = plain(get("title"));
    const url = link && URL.canParse(link, address) && /^https?:/.test(new URL(link, address).href) ? new URL(link, address).href : null;
    if (Number.isFinite(at) && (title || url)) found.push({ id: (plain(get("guid", "id")) || url || title).slice(0, 500), title: title.slice(0, 500), text: plain(get("description", "summary", "content:encoded", "content").slice(0, 20_000)).slice(0, 1_500), url, at });
  }
  return found;
}
