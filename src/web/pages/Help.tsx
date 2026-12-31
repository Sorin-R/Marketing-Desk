import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { useApp } from "../app.tsx";
import type { Part, Topic } from "../help/topics.ts";
import { go, Link, usePath } from "../router.tsx";
import { Badge, Dialog, Loading, useLoad } from "../ui.tsx";

/** The words come only when somebody opens this page. Each picture comes when it is on the screen. */
const PICTURES = import.meta.glob<string>("../help/img/*.webp", { eager: true, query: "?url", import: "default" });
const picture = (id: string) => PICTURES[`../help/img/${id}.webp`];

const plain = (t: Topic) => [t.title, t.what, t.needs, t.care, ...t.steps, t.see, t.know].join(" ").replace(/\*\*|~|\]\(https[^)]+\)|\[|\{[\w-]+\}/g, " ").toLowerCase();
const at = (id: string) => `/help?topic=${id}`;

export function Help() {
  const { data, error } = useLoad(async () => (await import("../help/topics.ts")).PARTS, []);
  return data ? <Guide parts={data} /> : <><h1>Help</h1><Loading error={error} /></>;
}

function Guide({ parts }: { parts: Part[] }) {
  const { query } = usePath();
  const { state } = useApp();
  const [find, setFind] = useState("");
  const [large, setLarge] = useState<Topic | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const known = useMemo(() => {
    const list = parts.flatMap((part) => part.topics.map((topic) => ({ part, topic, text: plain(topic) })));
    return { list, numbers: new Map(list.map(({ topic }, i) => [topic.id, i + 1])) };
  }, [parts]);
  const wanted = query.get("topic");
  const words = find.toLowerCase().split(/\s+/).filter(Boolean);
  const found = words.length ? known.list.filter(({ text }) => words.every((w) => text.includes(w))) : null;
  const open = parts.find((p) => p.id === query.get("part") || p.topics.some((t) => t.id === wanted)) ?? null;

  const show = (id: string) => {
    const card = document.getElementById(`topic-${id}`);
    card?.scrollIntoView({ block: "start" });
    card?.focus({ preventScroll: true });
  };
  useEffect(() => { if (wanted) show(wanted); }, [wanted]);
  // A link leads out of the search. A second press on the same link still goes to its topic.
  const To = ({ id, children }: { id: string; children: ReactNode }) => <Link to={at(id)} onClick={() => { setFind(""); setTimeout(() => show(id)); }}>{children}</Link>;

  /** **a name on the screen**, ~to type~, [a link](https://…) and {another topic}. */
  const say = (text: string): ReactNode[] => text.split(/(\*\*.+?\*\*|~.+?~|\[[^\]]+\]\(https[^)]+\)|\{[\w-]+\})/).map((s, i) => {
    if (s.startsWith("**")) return <b key={i}>{s.slice(2, -2)}</b>;
    if (/^~.+~$/.test(s)) return <q key={i}>{s.slice(1, -1)}</q>;
    const link = /^\[([^\]]+)\]\((https[^)]+)\)$/.exec(s);
    if (link) return <a key={i} href={link[2]} target="_blank" rel="noreferrer">{link[1]}</a>;
    const other = /^\{([\w-]+)\}$/.exec(s);
    return other ? <To key={i} id={other[1]!}>{known.numbers.get(other[1]!)}</To> : s;
  });
  const card = (t: Topic) => (
    <article key={t.id} id={`topic-${t.id}`} className="card help-topic" tabIndex={-1} aria-labelledby={`name-${t.id}`}>
      <h3 id={`name-${t.id}`}><span className="number">{known.numbers.get(t.id)}</span><span>{t.title} {t.since === state.version && <Badge tone="info">New</Badge>}</span></h3>
      <p>{say(t.what)}</p>
      {t.needs && <p className="muted">Cost and needs: {say(t.needs)}</p>}
      {t.care && <p className="care">{say(t.care)}</p>}
      <ol>{t.steps.map((s, i) => <li key={i}>{say(s)}</li>)}</ol>
      {t.picture && <button type="button" className="shot" aria-label={`Make the picture larger: ${t.picture.shows}`} onClick={() => setLarge(t)}><img src={picture(t.id)} alt={t.picture.shows} width={t.picture.width} height={t.picture.height} loading="lazy" decoding="async" /></button>}
      {(t.see || t.know) && <dl>{t.see && <div><dt>You should see</dt><dd>{say(t.see)}</dd></div>}{t.know && <div><dt>Good to know</dt><dd>{say(t.know)}</dd></div>}</dl>}
    </article>
  );
  const next = open && parts[parts.indexOf(open) + 1];

  return (
    <div className="help-page">
      <div className="page-head"><h1>Help</h1>{(open || found) && <Link to="/help" className="button normal" onClick={() => setFind("")}>All topics</Link>}</div>
      <div className="help-find">
        <label htmlFor="help-find">Find a topic</label>
        <input ref={field} id="help-find" type="search" value={find} placeholder="ChatGPT, Instagram, subtitles" autoComplete="off" onChange={(e) => setFind(e.target.value)} />
        <p className="muted" role="status">{found ? (found.length ? `${found.length} ${found.length === 1 ? "topic" : "topics"} found` : "Nothing found. Try another word.") : `${known.list.length} topics, with pictures of an invented business`}</p>
      </div>
      {found ? found.map(({ topic }) => card(topic)) : open ? (
        <section aria-labelledby="help-part">
          <h2 id="help-part">{open.title}</h2>
          <p className="muted">{say(open.about)}</p>
          {open.topics.map(card)}
          {next && <div className="actions start"><button type="button" className="button normal" onClick={() => go(`/help?part=${next.id}`)}>Next: {next.title}</button></div>}
        </section>
      ) : (
        <>
          <p className="help-key">Words like <b>New post</b> are buttons and names on the screen. Words like <q>this</q> are for you to type. In the pictures, an orange frame shows the important button.</p>
          <div className="help-parts">
            {parts.map((p) => (
              <section key={p.id} className="card" aria-labelledby={`part-${p.id}`}>
                <h2 id={`part-${p.id}`}><Link to={`/help?part=${p.id}`}>{p.title}</Link></h2>
                <ol start={known.numbers.get(p.topics[0]!.id)}>{p.topics.map((t) => <li key={t.id}><To id={t.id}>{t.title}</To> {t.since === state.version && <Badge tone="info">New</Badge>}</li>)}</ol>
              </section>
            ))}
          </div>
        </>
      )}
      {large?.picture && <Dialog title={large.title} onClose={() => setLarge(null)} wide><div className="help-large"><img src={picture(large.id)} alt={large.picture.shows} /></div></Dialog>}
    </div>
  );
}
