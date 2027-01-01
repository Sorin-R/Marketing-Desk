/** The assistant on the screen: its mark, the places to ask it, and what the app looks after by itself. */
import { type KeyboardEvent, type ReactNode, useCallback, useEffect, useId, useRef, useState } from "react";
import type { Watch } from "../shared/watch.ts";
import { api } from "./api.ts";
import { AddButton, AddedList, DropHere, useAdded, useDrop } from "./attach.tsx";
import { useApp } from "./app.tsx";
import { Icon, type IconName } from "./icons.tsx";
import { ago, JOB_PAGES, wordsFor } from "./jobs.ts";
import { go, Link } from "./router.tsx";
import { SpeakButton } from "./spoken.tsx";
import { askChat } from "./tools.tsx";
import { Button, Dialog } from "./ui.tsx";

/** Its paths turn quickly while the assistant works. A small one stands still otherwise, so nothing moves without a reason. */
export function Core({ working, large }: { working?: boolean; large?: boolean }) {
  return (
    <span className={`core ${large ? "large" : ""} ${working ? "working" : ""}`} aria-hidden>
      <svg viewBox="0 0 64 64" className="out"><path d="M32 4a28 28 0 1 1-24.2 14" /><circle cx="12.2" cy="12.2" r="3.4" className="full" /></svg>
      {large && <svg viewBox="0 0 64 64" className="in"><circle cx="32" cy="32" r="19.5" strokeDasharray="1.5 6.67" /></svg>}
      <i />
    </span>
  );
}

export const IDEAS: [IconName, string, string][] = [
  ["plan", "Plan next week", "Plan three posts for next week about our best product"],
  ["pictures", "Post with a picture", "Write a post about our best product and make a picture for it"],
  ["videos", "Make a short video", "Make a short video about our best product"],
  ["metrics", "Look at my results", "Look at my results. What worked, what did not, and what should I post next?"],
  ["channels", "Find local networks", "Which local networks should we use in Germany?"],
  ["posts", "Thank our customers", "Write a friendly post that thanks our customers for this year"],
  ["tools", "Build a tool", "Add a tool to send promotions by email"],
];
const AT_ONCE = 3;

/** On Home: what is written here is sent to the assistant, and its answer opens in the chat. */
export function AskBar() {
  const { connections, settings } = useApp();
  const [text, setText] = useState("");
  const [from, setFrom] = useState(0);
  const box = useRef<HTMLTextAreaElement>(null);
  const added = useAdded();
  const { over, drop, paste } = useDrop(added.files);
  if (!connections.length) return null;
  const nothing = added.waiting || (!text.trim() && !added.ready.length);
  const send = () => { if (!nothing) askChat(text.trim(), true, added.ready); };
  // They only change when somebody asks for others. Something that moves by itself is hard to press.
  const shown = Array.from({ length: AT_ONCE }, (_, i) => IDEAS[(from + i) % IDEAS.length]!);
  return (
    <div className="ask" {...drop}>
      <form className="composer" onSubmit={(e) => { e.preventDefault(); send(); }}>
        {over && <DropHere />}
        <AddedList added={added} model={connections.find((c) => c.id === (settings.roles.chat ?? settings.roles.default)) ?? null} />
        <AddButton added={added} />
        <textarea
          ref={box} aria-label="Ask the assistant" rows={1} value={text} placeholder="What should the assistant do for you?" onChange={(e) => setText(e.target.value)} onPaste={paste}
          onKeyDown={(e: KeyboardEvent) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); } }}
        />
        <button type="submit" className="send" aria-label="Send" title={added.waiting ? "Wait until everything is added" : "Send"} disabled={nothing}><Icon name="send" /></button>
      </form>
      <div className="ideas">
        <SpeakButton chip />
        {shown.map(([icon, name, ask]) => <button type="button" key={`${from}${name}`} className="idea" title={ask} onClick={() => { setText(ask); box.current?.focus(); }}><Icon name={icon} />{name}</button>)}
        <button type="button" className="idea other" onClick={() => setFrom((from + AT_ONCE) % IDEAS.length)}><Icon name="refresh" />Other ideas</button>
      </div>
    </div>
  );
}

/** Asks the server what the app is doing: often while something is going on, otherwise now and then. */
export function useWatch(): [Watch | null, () => void] {
  const [watch, setWatch] = useState<Watch | null>(null);
  const look = useRef(() => {});
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>, gone = false, asked = 0;
    look.current = () => {
      const mine = ++asked;
      clearTimeout(timer);
      if (document.visibilityState !== "visible") return;
      void api.get<Watch>("/watch").catch(() => null).then((next) => {
        if (gone || mine !== asked) return;
        // The same answer again is no reason to draw the page again.
        if (next) setWatch((old) => (JSON.stringify(old) === JSON.stringify(next) ? old : next));
        timer = setTimeout(look.current, next && (next.chat || next.jobs.some((j) => j.busy)) ? 3_000 : 20_000);
      });
    };
    const seen = () => look.current();
    seen();
    document.addEventListener("visibilitychange", seen);
    return () => { gone = true; clearTimeout(timer); document.removeEventListener("visibilitychange", seen); };
  }, []);
  return [watch, useCallback(() => look.current(), [])];
}

/** In the bar at the top, only while something is being done. */
export function Doing({ watch, path }: { watch: Watch | null; path: string }) {
  const job = watch?.jobs.find((j) => j.busy);
  const [text, to] = watch?.chat ? ["The assistant is answering", `/chat/${watch.chat.id}`] : job ? [job.busy!, JOB_PAGES[job.id][1]] : [null, ""];
  if (!text || to === path) return null;
  return <Link to={to} className="doing" title={text}><Core working /><span>{text}</span></Link>;
}

/** On Home: every job of the app, with what is true at this moment. */
export function Jobs() {
  const { watch, settings } = useApp();
  const now = Date.now();
  if (!watch) return null;
  return (
    <section aria-labelledby="jobs">
      <h2 id="jobs">Working for you</h2>
      <ul className="jobs">
        {watch.jobs.map((j) => {
          const [name, to, icon] = JOB_PAGES[j.id], { state, big, small } = wordsFor(j, now, settings.paused);
          return <li key={j.id}><Link to={to} className={`job ${state}`} title={j.last === null ? undefined : `Last time ${ago(j.last, now)}`}><span className="job-name"><Icon name={icon} />{name}<i aria-hidden /></span><strong>{big}</strong><span className="muted">{small}</span></Link></li>;
        })}
      </ul>
    </section>
  );
}

/** One thing that waits for the owner. */
export const Need = ({ icon, bad, title, children, to, action }: { icon: IconName; bad?: boolean; title: string; children?: ReactNode; to: string; action: string }) => (
  <li className={`need ${bad ? "bad" : ""}`}><Icon name={icon} /><p><strong>{title}</strong> {children}</p><Link to={to} className="button normal">{action}</Link></li>
);

const PLACES: [icon: IconName, name: string, to: string, also: string][] = [
  ["help", "Help", "/help", "how guide instructions topics learn"],
  ["plus", "New post", "/posts/new", "write create publish"], ["home", "Home", "/", "start overview"], ["inbox", "Inbox", "/inbox", "comments reviews answers"], ["chat", "Chat", "/chat", "assistant ask"],
  ["plan", "Weekly plan", "/plan", "week drafts"], ["bulb", "Ideas", "/ideas", "questions again old repeat why worked notes learn"], ["calendar", "Calendar", "/calendar", "planned dates"], ["posts", "Posts", "/posts", "drafts published search"], ["pictures", "Pictures", "/pictures", "photos images upload"], ["videos", "Videos", "/videos", "films clips upload"],
  ["metrics", "Metrics", "/metrics", "numbers results charts views likes"], ["metrics", "Metrics: Reports", "/metrics/reports", "weekly monthly numbers email"], ["competitors", "Competitors", "/competitors", "others watch"], ["contacts", "Contacts", "/contacts", "customers people email"],
  ["channels", "Channels", "/channels", "networks connect facebook instagram"], ["tools", "Tools", "/tools", "build"], ["business", "Business", "/business", "profile company products"], ["videos", "Make a video with AI", "/videos", "film scene photo alive reel"], ["settings", "Settings: AI models", "/settings", "openai key provider model test"],
  ["look", "Settings: Appearance", "/settings?tab=look", "dark light colour glass background design"], ["stop", "Settings: Publishing", "/settings?tab=publishing", "stop time zone late"], ["channels", "Settings: Your Wi-Fi", "/settings?tab=wifi", "phone tablet network open"], ["chat", "Settings: Your phone", "/settings?tab=phone", "telegram approve"], ["list", "Settings: Activity", "/settings?tab=activity", "history log"],
];
const MOST = 7;
/** Every word that was typed begins a word of the page. */
function placesFor(text: string): typeof PLACES {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  const fits = (all: string) => { const there = all.toLowerCase().split(/[\s:-]+/); return words.every((w) => there.some((t) => t.startsWith(w))); };
  const byName = PLACES.filter(([, name]) => fits(name));
  return [...byName, ...PLACES.filter((p) => !byName.includes(p) && fits(`${p[1]} ${p[3]}`))].slice(0, MOST);
}
export const isMac = /mac|iphone|ipad/i.test(navigator.userAgent);

/** Opens with Ctrl and K on every page: go somewhere, or ask the assistant. */
export function Command({ onClose }: { onClose: () => void }) {
  const { connections } = useApp();
  const [text, setText] = useState("");
  const [at, setAt] = useState(0);
  const list = useId();
  const field = useRef<HTMLInputElement>(null);
  // The window opens with its close button chosen. Here somebody wants to type at once.
  useEffect(() => field.current?.focus(), []);
  const ask = text.trim();
  const found = placesFor(text);
  const options: { key: string; icon: IconName | null; name: string; note?: string; pick: () => void }[] = [
    ...found.map(([icon, name, to]) => ({ key: to, icon, name, pick: () => go(to) })),
    ...(ask && connections.length ? [{ key: "ask", icon: null, name: ask, note: "Ask the assistant", pick: () => askChat(ask, true) }] : []),
  ];
  const chosen = Math.min(at, options.length - 1);
  const take = (i: number) => { const o = options[i]; if (!o) return; onClose(); o.pick(); };
  const keys = (e: KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return;
    const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
    if (step && options.length) { e.preventDefault(); setAt((chosen + step + options.length) % options.length); }
    if (e.key === "Enter") { e.preventDefault(); take(chosen); }
  };
  return (
    <Dialog title="Ask, or open a page" onClose={onClose}>
      <div className="command-field"><Core /><input ref={field} type="text" role="combobox" aria-label="A page, or a question for the assistant" aria-expanded aria-controls={list} aria-activedescendant={options.length ? `${list}-${chosen}` : undefined} autoComplete="off" placeholder="Type a page or a question" value={text} onChange={(e) => { setText(e.target.value); setAt(0); }} onKeyDown={keys} /></div>
      <ul className="command-list" role="listbox" id={list} aria-label="What you can do">
        {options.map((o, i) => (
          <li key={o.key} id={`${list}-${i}`} role="option" aria-selected={i === chosen} onMouseMove={() => setAt(i)} onClick={() => take(i)}>
            {o.icon ? <Icon name={o.icon} /> : <Core />}<span className="grow">{o.name}</span>{o.note && <span className="muted">{o.note}</span>}
          </li>
        ))}
      </ul>
      {!options.length && <p className="muted">No page has this name. <Button kind="quiet" onClick={() => { onClose(); go("/settings"); }}>Add an AI model to ask questions</Button></p>}
    </Dialog>
  );
}
