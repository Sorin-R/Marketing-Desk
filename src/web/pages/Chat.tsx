import { type KeyboardEvent, type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { byAge, putIn } from "../../shared/chats.ts";
import type { Attached } from "../../shared/attach.ts";
import { learnText, type Skill } from "../../shared/skills.ts";
import { type ChatEvent, type ChatMessageView, type ChatView, type Effort, EFFORTS, type Picture, type Post, type ShownCards } from "../../shared/types.ts";
import { Core, IDEAS } from "../agent.tsx";
import { UsingPlan } from "../ai-signin.tsx";
import { api, errorText } from "../api.ts";
import { useApp } from "../app.tsx";
import { AddButton, type Added, AddedList, DropHere, SentList, useAdded, useDrop } from "../attach.tsx";
import { Icon } from "../icons.tsx";
import { Markdown } from "../Markdown.tsx";
import { PictureSet } from "../pictures.tsx";
import { PostCard } from "../posts.tsx";
import { go, Link } from "../router.tsx";
import { LiveSkill, SaveAsSkill, SkillLabels, SkillsButton, useSkills, useSlash } from "../skills.tsx";
import { useSpeech } from "../speech.tsx";
import { LiveRequest, LiveTool } from "../tools.tsx";
import { PlannedVideo } from "../video/planned.tsx";
import { Button, copyText, Dialog, Field, Loading, Menu, Notice, useAction, useToast } from "../ui.tsx";

interface ToolView extends ShownCards { id?: string; name: string; label: string; state: "running" | "done" | "error" }
/** What the assistant wrote and did, in the order in which it came. */
type Part = { kind: "text"; text: string } | { kind: "tools"; tools: ToolView[] };
interface Message { role: "user" | "assistant"; text: string; attached?: Attached[]; parts: Part[]; notices?: string[]; error?: string }

const EFFORT: Record<Effort, [string, string]> = { auto: ["Automatic", "The model decides"], low: ["Low", "Fast and cheap"], medium: ["Medium", "For most things"], high: ["High", "Thinks longer"], maximum: ["Maximum", "Slowest, costs most"] };
const PLACE = "chat-effort";

function fromServer(list: ChatMessageView[]): Message[] {
  return list.map((m) => ({
    role: m.role, text: m.text, attached: m.attached,
    parts: (m.steps ?? []).flatMap((s): Part[] => [
      ...(s.text ? [{ kind: "text" as const, text: s.text }] : []),
      ...(s.tools.length ? [{ kind: "tools" as const, tools: s.tools.map(({ error, ...t }) => ({ ...t, state: error ? "error" as const : "done" as const })) }] : []),
    ]).reduce<Part[]>((all, p) => { const last = all.at(-1); if (p.kind === "tools" && last?.kind === "tools") last.tools.push(...p.tools); else all.push(p); return all; }, []),
  }));
}
/** Adds a piece of an answer that is still arriving. */
function grow(m: Message, e: ChatEvent): Message {
  if (e.type === "notice") return { ...m, notices: [...(m.notices ?? []), e.text] };
  if (e.type === "error") return { ...m, error: e.text };
  if (e.type === "end") return m;
  const last = m.parts.at(-1), before = m.parts.slice(0, -1);
  if (e.type === "text") {
    if (last?.kind === "text") return { ...m, text: m.text + e.text, parts: [...before, { kind: "text", text: last.text + e.text }] };
    return e.text.trim() ? { ...m, text: m.text + e.text, parts: [...m.parts, { kind: "text", text: e.text.trimStart() }] } : m;
  }
  if (m.parts.some((p) => p.kind === "tools" && p.tools.some((t) => t.id === e.id))) return { ...m, parts: m.parts.map((p) => (p.kind === "tools" ? { ...p, tools: p.tools.map((t) => (t.id === e.id ? e : t)) } : p)) };
  // Between two tools there is often only an empty line.
  const tools = last?.kind === "tools" ? last : null;
  return { ...m, parts: tools ? [...before, { kind: "tools", tools: [...tools.tools, e] }] : [...(last?.kind === "text" && !last.text.trim() ? before : m.parts), { kind: "tools", tools: [e] }] };
}

export function Chat({ id }: { id: number | null }) {
  const { connections, settings, reload, lookAgain } = useApp();
  const [chats, setChats] = useState<ChatView[] | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(id === null);
  const [listOpen, setListOpen] = useState(false);
  const [effort, setEffort] = useState<Effort | null>(() => EFFORTS.find((e) => e === localStorage.getItem(PLACE)) ?? null);
  const live = useRef<number | null>(null);
  const shown = useRef(id);
  shown.current = id;
  const scroller = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const [below, setBelow] = useState(false);
  const follow = useRef(true);
  const [, runModel] = useAction();
  const added = useAdded(), skills = useSkills(id), slash = useSlash(text, setText, skills);
  const speech = useSpeech((words) => {
    const field = box.current!, next = putIn(field.value, field.selectionEnd, words);
    setText(next.text);
    requestAnimationFrame(() => { field.focus(); field.setSelectionRange(next.at, next.at); });
  });
  const { over, drop, paste } = useDrop(added.files);

  const loadChats = useCallback(() => api.get<ChatView[]>("/chats").then(setChats, (e) => setError(errorText(e))), []);
  useEffect(() => void loadChats(), [loadChats]);
  useEffect(() => setListOpen(false), [id]);

  const { set: setSkills } = skills;
  // Opens a chat. If the assistant is still working on it from before, look again until it is done.
  useEffect(() => {
    if (id !== null && live.current === id) return;
    setMessages([]);
    setError(null);
    setBusy(false);
    setLoaded(id === null);
    setSkills([]);
    follow.current = true;
    if (id === null) return void box.current?.focus({ preventScroll: true });
    let timer: ReturnType<typeof setTimeout>;
    let gone = false, first = true;
    const look = async () => {
      try {
        const r = await api.get<{ messages: ChatMessageView[]; busy: boolean; skills: number[] }>(`/chats/${id}`);
        if (gone) return;
        if (first) setSkills(r.skills);
        first = false;
        setMessages(fromServer(r.messages));
        setBusy(r.busy);
        setLoaded(true);
        if (r.busy) timer = setTimeout(() => void look(), 2000);
      } catch (e) {
        if (!gone) setError(errorText(e));
      }
    };
    void look();
    return () => {
      gone = true;
      clearTimeout(timer);
    };
  }, [id, setSkills]);
  // The end stays in sight while an answer arrives. Whoever scrolls up to read something is left alone.
  const toEnd = useCallback(() => { const s = scroller.current; if (s) s.scrollTop = s.scrollHeight; }, []);
  useEffect(() => { if (follow.current) toEnd(); }, [messages, toEnd]);
  // Cards below an answer load a moment later and make it longer.
  const inside = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!inside.current) return;
    const watch = new ResizeObserver(() => { if (follow.current) toEnd(); });
    watch.observe(inside.current);
    return () => watch.disconnect();
  }, [toEnd, loaded, messages.length > 0]);
  const top = useRef(0);
  const scrolled = () => {
    const s = scroller.current!, away = s.scrollHeight - s.scrollTop - s.clientHeight > 60;
    // Only a person scrolls up. If the end is far away without that, the answer just grew.
    if (!away) follow.current = true;
    else if (s.scrollTop < top.current) follow.current = false;
    top.current = s.scrollTop;
    setBelow(away && !follow.current);
  };

  /** learn: the assistant writes down what worked, in this skill or in a new one. What stands in the text field stays there. */
  const send = async (message: string, things: Added[] = added.ready, learn?: { skill: number | null }) => {
    if ((!message.trim() && !things.length) || (added.waiting && !learn) || busy || (speech.active && !learn)) return;
    setBusy(true);
    setError(null);
    if (!learn) { setText(""); added.put([]); }
    follow.current = true;
    let chatId = id;
    try {
      const fresh = chatId === null;
      if (chatId === null) {
        chatId = (await api.post<ChatView>("/chats")).id;
        live.current = chatId;
        go(`/chat/${chatId}`, { replace: true });
      }
      live.current = chatId;
      setMessages((m) => [...m, { role: "user", text: message, parts: [], attached: things.flatMap((t) => t.shown ?? []) }, { role: "assistant", text: "", parts: [] }]);
      const mine = chatId;
      await skills.ready(chatId, fresh);
      await api.stream<ChatEvent>(`/chats/${chatId}`, { text: message, attach: things.map((t) => t.send), ...(effort && { effort }), ...(learn && { learn }) }, (e) => {
        if (shown.current === mine) setMessages((list) => list.map((m, i) => (i === list.length - 1 ? grow(m, e) : m)));
      });
    } catch (e) {
      if (shown.current === chatId || chatId === null) {
        setError(errorText(e));
        if (!learn) { setText(message); added.put(things); }
        setMessages((m) => (m.at(-1)?.role === "assistant" && !m.at(-1)!.parts.length ? m.slice(0, -2) : m));
      }
    } finally {
      if (live.current === chatId) live.current = null;
      if (shown.current === chatId || shown.current === id) setBusy(false);
      void loadChats();
    }
  };
  const learn = (s: Skill | null) => void send(learnText(s?.name ?? null), [], { skill: s?.id ?? null });
  const stop = () => { if (id !== null) void api.post(`/chats/${id}/stop`).catch(() => undefined); };

  // The rest of the app shows that the assistant works, also after somebody went to another page.
  useEffect(() => { const timer = setTimeout(lookAgain, 300); return () => clearTimeout(timer); }, [busy, lookAgain]);

  const none = connections.length === 0;
  // Another screen can open the chat with a message. It is used once, so going back does not send it again.
  const { put } = added;
  const first = useRef(send);
  first.current = send;
  useEffect(() => {
    const s = history.state as { ask?: string; send?: boolean; added?: Added[] } | null;
    if (id !== null || (!s?.ask && !s?.added?.length)) return;
    history.replaceState(null, "");
    if (s.send && !none) return void first.current(s.ask ?? "", s.added ?? []);
    setText(s.ask ?? "");
    put(s.added ?? []);
  }, [id, none, put]);

  const model = connections.find((c) => c.id === (settings.roles.chat ?? settings.roles.default)) ?? null;
  const chooseEffort = (next: Effort | null) => { setEffort(next); if (next) localStorage.setItem(PLACE, next); else localStorage.removeItem(PLACE); };
  const composer = (
    <form className={`composer ${busy ? "busy" : ""}`} onSubmit={(e) => { e.preventDefault(); void send(text); }}>
      {busy && <span className="runner" aria-hidden />}
      {slash.list}
      <SkillLabels skills={skills} />
      <AddedList added={added} model={model} />
      <textarea
        ref={box} aria-label="Your message" rows={1} value={text} disabled={none} placeholder={messages.length ? "Reply, or ask for something else" : "Ask for a post, a campaign, advice, or a new tool"} onChange={(e) => setText(e.target.value)} onPaste={paste} {...slash.field}
        onKeyDown={(e: KeyboardEvent) => {
          if (slash.keys(e)) return;
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(text); }
          if (e.key === "Escape" && busy && !speech.active) stop();
        }}
      />
      {speech.trouble}
      <div className="composer-bar">
        {speech.status}
        {!speech.active && <AddButton added={added} disabled={none} />}
        {model && !speech.active && (
          <Menu className="chip-button" label={`Model ${model.model}, effort ${EFFORT[effort ?? model.effort][0]}. Change`} button={<><span className="model">{model.model}</span><span className="muted wide-only">{EFFORT[effort ?? model.effort][0]}</span><Icon name="down" /></>} groups={[
            { title: "Model for the chat", items: connections.map((c) => ({ key: `m${c.id}`, label: c.model, note: c.label, on: c.id === model.id, pick: () => void runModel(async () => { await api.put("/llm/roles", { ...settings.roles, chat: c.id }); await reload(); }) })) },
            { title: "How hard it thinks", items: EFFORTS.map((e) => ({ key: e, label: EFFORT[e][0], note: e === model.effort ? `${EFFORT[e][1]}. As in the settings` : EFFORT[e][1], on: e === (effort ?? model.effort), pick: () => chooseEffort(e === model.effort ? null : e) })) },
          ]} />
        )}
        {!none && !speech.active && <SkillsButton skills={skills} />}
        {model?.account && !speech.active && <UsingPlan />}
        <span className="composer-end">
          {!none && speech.button}
          {messages.length > 0 && !none && !speech.active && <SaveAsSkill skills={skills} disabled={busy} onPick={learn} />}
          {busy && id !== null ? <button type="button" className="send" aria-label="Stop the answer" title="Stop the answer" onClick={stop}><Icon name="stop" /></button> : <button type="submit" className="send" aria-label="Send" title="Send" disabled={none || busy || speech.active || added.waiting || (!text.trim() && !added.ready.length)}><Icon name="send" /></button>}
        </span>
      </div>
    </form>
  );
  const empty = loaded && !messages.length;
  const open = chats?.find((c) => c.id === id) ?? null;
  const list = <ChatList chats={chats} id={id} onChange={loadChats} />;
  return (
    <div className="chat">
      <aside className="chat-list" aria-label="Chats">{list}</aside>
      <section className={`chat-main ${empty ? "empty" : ""}`} aria-label="Chat" {...(!none && drop)}>
        {over && <DropHere />}
        <header className="chat-head">
          <button type="button" className="button quiet show-list" onClick={() => setListOpen(true)}><Icon name="list" />Chats</button>
          <h1>{open?.title ?? "New chat"}</h1>
          {open && <ChatMenu chat={open} current onChange={loadChats} />}
          {id !== null && <Link to="/chat" className="icon-button show-list" aria-label="New chat"><Icon name="plus" /></Link>}
        </header>
        <div className="thread" ref={scroller} onScroll={scrolled}>
          <div className="thread-in" ref={inside}>
            {none && <Notice title="The chat needs an AI model"><Link to="/settings">Add one in Settings</Link></Notice>}
            {!loaded && !error && <Loading />}
            {empty && !none && (
              <div className="welcome">
                <Core large />
                <h2>What should we work on?</h2>
                <p className="muted">Everything the assistant prepares waits for your approval.</p>
              </div>
            )}
            {messages.map((m, i) => <Turn key={i} message={m} working={busy && i === messages.length - 1} onSkill={skills.load} />)}
            {error && <Notice kind="bad">{error}</Notice>}
          </div>
        </div>
        <div className="dock">
          {below && !empty && <button type="button" className="to-end" aria-label="Go to the newest message" onClick={() => { follow.current = true; toEnd(); }}><Icon name="down" /></button>}
          {composer}
          {skills.dialogs}
          {empty && !none && <div className="ideas">{IDEAS.map(([icon, name, ask]) => <button type="button" key={name} className="idea" title={ask} onClick={() => { setText(ask); box.current?.focus(); }}><Icon name={icon} />{name}</button>)}</div>}
        </div>
      </section>
      {listOpen && <Dialog title="Chats" drawer onClose={() => setListOpen(false)}><div onClick={(e) => { if ((e.target as HTMLElement).closest("a")) setListOpen(false); }}>{list}</div></Dialog>}
    </div>
  );
}

const SEARCH_FROM = 6;
function ChatList({ chats, id, onChange }: { chats: ChatView[] | null; id: number | null; onChange: () => Promise<void> }) {
  const [find, setFind] = useState("");
  const words = find.trim().toLowerCase();
  const found = chats?.filter((c) => c.title.toLowerCase().includes(words)) ?? [];
  return (
    <>
      <Link to="/chat" className="button normal new-chat" aria-current={id === null ? "page" : undefined}><Icon name="plus" />New chat</Link>
      {(chats?.length ?? 0) >= SEARCH_FROM && <div className="find"><Icon name="search" /><input type="search" aria-label="Find a chat" placeholder="Find a chat" value={find} onChange={(e) => setFind(e.target.value)} /></div>}
      <div className="chat-groups">
        {byAge(found, Date.now()).map((g) => (
          <section key={g.title} aria-label={g.title}>
            <h2>{g.title}</h2>
            <ul>{g.items.map((c) => <li key={c.id}><Link to={`/chat/${c.id}`} title={c.title} aria-current={c.id === id ? "page" : undefined}>{c.title}</Link><ChatMenu chat={c} current={c.id === id} onChange={onChange} /></li>)}</ul>
          </section>
        ))}
        {chats && !found.length && <p className="muted help">{chats.length ? "No chat has this name." : "Your chats appear here."}</p>}
      </div>
    </>
  );
}

function ChatMenu({ chat, current, onChange }: { chat: ChatView; current: boolean; onChange: () => Promise<void> }) {
  const [doing, setDoing] = useState<"rename" | "remove" | null>(null);
  const [title, setTitle] = useState("");
  const [busy, run] = useAction();
  const done = async () => { await onChange(); setDoing(null); };
  return (
    <>
      <Menu className="icon-button dots" end label={`Rename or delete “${chat.title}”`} button={<Icon name="more" />} groups={[{ items: [
        { key: "rename", label: "Rename", icon: "pen", pick: () => { setTitle(chat.title); setDoing("rename"); } },
        { key: "remove", label: "Delete", icon: "bin", danger: true, pick: () => setDoing("remove") },
      ] }]} />
      {doing === "rename" && (
        <Dialog title="Rename the chat" onClose={() => setDoing(null)}>
          <form onSubmit={(e) => { e.preventDefault(); void run(async () => { await api.put(`/chats/${chat.id}`, { title }); await done(); }); }}>
            <Field label="Name">{(p) => <input {...p} data-first required maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} />}</Field>
            <div className="actions"><Button onClick={() => setDoing(null)}>Cancel</Button><Button type="submit" kind="primary" busy={busy} disabled={!title.trim()}>Save</Button></div>
          </form>
        </Dialog>
      )}
      {doing === "remove" && (
        <Dialog title="Delete this chat?" onClose={() => setDoing(null)}>
          <p className="long">“{chat.title}” is deleted for good. Posts and tools that were made in it stay.</p>
          <div className="actions"><Button onClick={() => setDoing(null)}>Cancel</Button><Button kind="danger" busy={busy} onClick={() => void run(async () => { await api.delete(`/chats/${chat.id}`); if (current) go("/chat", { replace: true }); await done(); })}>Delete chat</Button></div>
        </Dialog>
      )}
    </>
  );
}

function Turn({ message: m, working, onSkill }: { message: Message; working: boolean; /** A skill was saved. */ onSkill: () => void }) {
  // Counts the films that went into a post, which is shown right above them.
  const [placed, setPlaced] = useState(0);
  const tools = m.parts.flatMap((p) => (p.kind === "tools" ? p.tools : []));
  const cards = <T,>(pick: (t: ToolView) => T[] | undefined) => [...new Set(tools.flatMap((t) => (t.state === "done" ? (pick(t) ?? []) : [])))];
  if (m.role === "user") return <div className="turn user">{!!m.attached?.length && <SentList list={m.attached} />}{m.text && <><div className="said-by-you">{m.text}</div><Copy text={m.text} /></>}</div>;
  const posts = cards((t) => t.posts), built = cards((t) => t.tools), requests = cards((t) => t.requests), pictures = cards((t) => t.pictures), videos = cards((t) => t.videos), learnt = cards((t) => t.skills);
  return (
    <div className="turn assistant" aria-busy={working}>
      {m.parts.map((p, i) => (p.kind === "text" ? <Markdown key={i} text={p.text} /> : <Steps key={i} tools={p.tools} active={working && i === m.parts.length - 1} />))}
      {posts.length > 0 && <div className="cards">{posts.map((p) => <LivePost key={`${p}/${tools.length}/${placed}`} id={p} />)}</div>}
      {built.map((t) => <LiveTool key={`${t}/${tools.length}/${working}`} id={t} />)}
      {requests.map((r) => <LiveRequest key={r} id={r} />)}
      {pictures.map((p) => <LivePicture key={p} id={p} />)}
      {videos.map((v) => <PlannedVideo key={`${v}/${tools.length}`} id={v} onPlaced={() => setPlaced((n) => n + 1)} />)}
      {learnt.map((s) => <LiveSkill key={s} id={s} onSaved={onSkill} />)}
      {m.notices?.map((n) => <Notice key={n} kind="warn">{n}</Notice>)}
      {m.error && <Notice kind="bad">{m.error}</Notice>}
      {working ? <Working text={tools.at(-1)?.state === "running" ? tools.at(-1)!.label : m.parts.at(-1)?.kind === "text" ? "Writing" : "Thinking"} /> : m.text && <Copy text={m.text} />}
    </div>
  );
}

/** What the assistant did, in one line that opens. While it works, all steps can be seen. */
function Steps({ tools, active }: { tools: ToolView[]; active: boolean }) {
  const failed = tools.filter((t) => t.state === "error").length;
  const lines = <ul>{tools.map((t, i) => <li key={t.id ?? i} className={t.state}>{t.state === "running" ? <span className="spinner" aria-hidden /> : <Icon name={t.state === "done" ? "check" : "close"} />}<span>{t.label}{t.state === "error" && " (did not work)"}</span></li>)}</ul>;
  if (active || tools.length === 1) return <div className="steps-taken">{lines}</div>;
  return <details className="steps-taken"><summary><Icon name="check" /><span>{tools.length} steps{failed > 0 && `, ${failed} did not work`}</span><Icon name="down" /></summary>{lines}</details>;
}

function Working({ text }: { text: string }) {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const from = Date.now(), timer = setInterval(() => setSeconds(Math.floor((Date.now() - from) / 1000)), 1000);
    return () => clearInterval(timer);
  }, []);
  return <p className="working"><Core working /><span className="shimmer">{text}</span>{seconds > 2 && <span className="muted" aria-hidden>{seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)} min ${seconds % 60} s`}</span>}</p>;
}

export function Copy({ text, children }: { text: string; children?: ReactNode }) {
  const [done, setDone] = useState(false);
  const toast = useToast();
  useEffect(() => {
    if (!done) return;
    const timer = setTimeout(() => setDone(false), 1600);
    return () => clearTimeout(timer);
  }, [done]);
  return <button type="button" className="copy-it" title="Copy" aria-label="Copy" onClick={() => void copyText(text).then(() => setDone(true), (e) => toast(errorText(e), true))}><Icon name={done ? "check" : "copy"} />{children}{done && <span>Copied</span>}</button>;
}

function LivePicture({ id }: { id: number }) {
  const [picture, setPicture] = useState<Picture | null | undefined>(undefined);
  useEffect(() => void api.get<{ pictures: Picture[] }>("/pictures").then((r) => setPicture(r.pictures.find((p) => p.id === id) ?? null), () => setPicture(null)), [id]);
  if (picture === undefined) return null;
  return picture ? <div className="card"><PictureSet item={picture} save /><p><Link to="/pictures">Open Pictures</Link></p></div> : <p className="muted">This picture was deleted.</p>;
}

function LivePost({ id }: { id: number }) {
  const [post, setPost] = useState<Post | null | undefined>(undefined);
  useEffect(() => void api.get<Post>(`/posts/${id}`).then(setPost, () => setPost(null)), [id]);
  if (post === undefined) return null;
  return post ? <PostCard post={post} onChange={setPost} onRemoved={() => setPost(null)} /> : <p className="muted">This post was deleted.</p>;
}
