import { Fragment, memo, type ReactNode } from "react";
import { Copy } from "./pages/Chat.tsx";

/** The few marks chat models use. It builds elements, never HTML text, so nothing can be injected. */
function inline(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(/\*\*(.+?)\*\*|`([^`]+)`|\[([^\]]{1,500})\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s<>"]+[^\s<>".,;:!?)])|(?<![\w*])\*(?!\s)([^*\n]+?)\*(?!\w)/g)) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const [whole, bold, code, label, href, url, italic] = m;
    const key = m.index;
    if (bold) out.push(<strong key={key}>{inline(bold)}</strong>);
    else if (code) out.push(<code key={key}>{code}</code>);
    else if (href || url) out.push(<a key={key} href={href ?? url} target="_blank" rel="noreferrer">{label ?? url}</a>);
    else out.push(<em key={key}>{italic}</em>);
    last = m.index + whole.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

/** Drawn again only when its text changes. While an answer arrives, the chat draws itself many times a second. */
export const Markdown = memo(function Markdown({ text }: { text: string }) {
  const blocks: ReactNode[] = [];
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; ) {
    const line = lines[i]!;
    const key = i;
    if (!line.trim()) { i++; continue; }
    if (line.startsWith("```")) {
      const from = ++i;
      while (i < lines.length && !lines[i]!.startsWith("```")) i++;
      const code = lines.slice(from, i++).join("\n");
      blocks.push(<div key={key} className="code-block"><div><span>{line.slice(3).trim().slice(0, 30) || "text"}</span><Copy text={code} /></div><pre>{code}</pre></div>);
      continue;
    }
    const heading = /^#{1,6}\s+(.*)$/.exec(line);
    if (heading) { blocks.push(<h4 key={key}>{inline(heading[1]!)}</h4>); i++; continue; }
    if (/^\s*(-{3,}|\*{3,})\s*$/.test(line)) { blocks.push(<hr key={key} />); i++; continue; }
    if (line.trim().startsWith("|") && /^\s*\|?[\s:|-]+\|?\s*$/.test(lines[i + 1] ?? "")) {
      const cells = (l: string) => l.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
      const head = cells(line);
      const rows: string[][] = [];
      for (i += 2; i < lines.length && lines[i]!.trim().startsWith("|"); i++) rows.push(cells(lines[i]!));
      blocks.push(
        <div className="table-scroll" key={key}>
          <table>
            <thead><tr>{head.map((c, n) => <th key={n}>{inline(c)}</th>)}</tr></thead>
            <tbody>{rows.map((r, n) => <tr key={n}>{r.map((c, k) => <td key={k}>{inline(c)}</td>)}</tr>)}</tbody>
          </table>
        </div>,
      );
      continue;
    }
    const bullet = /^\s*([-*•]|\d+[.)])\s+/;
    if (bullet.test(line)) {
      const ordered = /^\s*\d/.test(line);
      const items: string[] = [];
      for (; i < lines.length && (bullet.test(lines[i]!) || (/^\s{2,}\S/.test(lines[i]!) && items.length)); i++) {
        if (bullet.test(lines[i]!)) items.push(lines[i]!.replace(bullet, ""));
        else items[items.length - 1] += ` ${lines[i]!.trim()}`;
      }
      const list = items.map((t, n) => <li key={n}>{inline(t)}</li>);
      blocks.push(ordered ? <ol key={key}>{list}</ol> : <ul key={key}>{list}</ul>);
      continue;
    }
    const from = i;
    while (i < lines.length && lines[i]!.trim() && !/^(#{1,6}\s|```)/.test(lines[i]!) && (i === from || !bullet.test(lines[i]!))) i++;
    blocks.push(<p key={key}>{lines.slice(from, i).map((l, n) => <Fragment key={n}>{n > 0 && <br />}{inline(l)}</Fragment>)}</p>);
  }
  return <div className="markdown">{blocks}</div>;
});
