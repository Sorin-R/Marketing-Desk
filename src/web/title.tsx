import type { ReactNode } from "react";
import { address } from "./here.ts";
import { Icon } from "./icons.tsx";
import { Link } from "./router.tsx";

/** The name of a page, and beside it the way to its topics on the page Help. */
export function Title({ help, apart, children }: { /** A topic of help/topics.ts. */ help: string; /** In a new tab, where something unsaved could get lost. */ apart?: boolean; children: ReactNode }) {
  const to = `/help?topic=${help}`, look = { className: "icon-button no-print", title: "Help", "aria-label": "Help for this page" };
  return <div className="title"><h1>{children}</h1>{apart ? <a href={address(to)} target="_blank" rel="noreferrer" {...look}><Icon name="help" /></a> : <Link to={to} {...look}><Icon name="help" /></Link>}</div>;
}
