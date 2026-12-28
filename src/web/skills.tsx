/** The owner's skills: choosing one for a chat, writing one, and making one from what worked in a chat. */
import { type KeyboardEvent, type ReactNode, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { changes } from "../shared/marked.ts";
import { findSkills, MOST_ON, MOST_SKILLS, type Skill, SKILL_ABOUT, SKILL_NAME, SKILL_TEXT, type SkillDraft, type SkillIdea, type SkillVersion } from "../shared/skills.ts";
import { api, errorText } from "./api.ts";
import { showMoment } from "./format.ts";
import { Icon } from "./icons.tsx";
import { Badge, Button, Dialog, Field, Menu, Notice, useAction, useLoad, useToast } from "./ui.tsx";
import { UploadButton } from "./uploads.tsx";

const EMPTY: SkillDraft = { name: "", about: "", text: "" };
const same = (a: SkillDraft, b: SkillDraft) => a.name === b.name && a.about === b.about && a.text === b.text;
const only = ({ name, about, text }: SkillDraft): SkillDraft => ({ name, about, text });

/** One window to write a skill in: a new one, one that is there, or one that the assistant suggested. */
export function SkillEditor({ title, id, first, onSave, onClose }: { title: string; id: number | null; first: SkillDraft; onSave: (draft: SkillDraft) => Promise<void>; onClose: () => void }) {
  const [draft, setDraft] = useState(first);
  const [file, setFile] = useState<{ name: string; /** What was in it beside the text. */ left: string[] } | null>(null);
  const [version, setVersion] = useState<SkillVersion | null>(null);
  const [versions, setVersions] = useState<SkillVersion[]>([]);
  const [leaving, setLeaving] = useState(false);
  const [busy, run] = useAction();
  useEffect(() => { if (id !== null) void api.get<{ versions: SkillVersion[] }>(`/skills/${id}/versions`).then((r) => setVersions(r.versions), () => undefined); }, [id]);
  const unsaved = !same(first, draft);
  const close = () => (unsaved && !leaving ? setLeaving(true) : onClose());
  const read = (files: FileList | null) => {
    const given = files?.[0];
    if (!given) return;
    void run(async () => {
      const form = new FormData();
      form.set("file", given);
      const { left, ...found } = await api.post<SkillDraft & { left: string[] }>("/skills/read", form);
      setDraft(found);
      setFile({ name: given.name, left });
    });
  };
  return (
    <Dialog title={title} icon="skill" wide onClose={close}>
      {leaving && <Notice kind="warn" title="This is not saved yet"><div className="actions start"><Button onClick={onClose}>Close without saving</Button><Button onClick={() => setLeaving(false)}>Go on writing</Button></div></Notice>}
      {file ? (
        <Notice title={`From the file “${file.name}”`}>
          Read it before you save it, above all if somebody else wrote it. The assistant will work the way it says. It can never publish without your approval.
          {file.left.length > 0 && <p className="help">Left out, because the app runs no programs and opens no other files from a skill: {file.left.slice(0, 6).join(", ")}{file.left.length > 6 && ` and ${file.left.length - 6} more`}.</p>}
        </Notice>
      ) : id === null && same(first, EMPTY) && (
        <div className="row"><UploadButton busy={busy} step="Reading…" many={false} accept=".md,.markdown,.txt,.zip,.skill,text/markdown,text/plain" onFiles={read}>Fill in from a file</UploadButton><span className="help">A text, or a skill made for Claude or Codex, as SKILL.md or ZIP.</span></div>
      )}
      {version && <Notice title={`What the skill said until ${showMoment(version.until)}`}>Press Save to use this text again.</Notice>}
      <form onSubmit={(e) => { e.preventDefault(); void run(() => onSave(draft)); }}>
        <Field label="Name">{(p) => <input {...p} required maxLength={SKILL_NAME} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />}</Field>
        <Field label="When should the assistant use it?" help="With this, the assistant also finds the skill by itself.">{(p) => <textarea {...p} rows={2} maxLength={SKILL_ABOUT} value={draft.about} onChange={(e) => setDraft({ ...draft, about: e.target.value })} />}</Field>
        <Field label="What should it do?" help="Write it as you would explain it to a new colleague: the steps, what matters, and an example.">{(p) => <textarea {...p} rows={11} required maxLength={SKILL_TEXT} value={draft.text} onChange={(e) => setDraft({ ...draft, text: e.target.value })} />}</Field>
        <div className="actions sticky">
          {versions.length ? <Menu label="Earlier versions" button={<>Earlier versions<Icon name="down" /></>} groups={[{ title: "It said this until", items: versions.map((v) => ({ key: `${v.id}`, label: showMoment(v.until), note: v.name === draft.name ? undefined : v.name, pick: () => { setVersion(v); setDraft(only(v)); } })) }]} /> : <span />}
          <span className="actions">
            <Button onClick={close}>Cancel</Button>
            <Button kind="primary" type="submit" busy={busy} disabled={!draft.name.trim() || !draft.text.trim()}>Save</Button>
          </span>
        </div>
      </form>
    </Dialog>
  );
}

export interface ChatSkills {
  /** null: not loaded yet. */
  list: Skill[] | null;
  /** Switched on in this chat. */
  on: Skill[];
  toggle: (s: Skill) => void;
  /** What the server knows about the chat that was opened. */
  set: (on: number[]) => void;
  /** Before a message is sent: the server has to know them. */
  ready: (chat: number, fresh: boolean) => Promise<void>;
  load: () => void;
  write: (s: Skill | null) => void;
  remove: (s: Skill) => void;
  /** Not inside the form of the message: these windows have a form of their own. */
  dialogs: ReactNode;
}
export function useSkills(chat: number | null): ChatSkills {
  const [list, setList] = useState<Skill[] | null>(null);
  const [ids, setIds] = useState<number[]>([]);
  const [writing, setWriting] = useState<{ skill: Skill | null } | null>(null);
  const [leaving, setLeaving] = useState<Skill | null>(null);
  const [busy, run] = useAction();
  const saving = useRef<Promise<unknown>>(Promise.resolve());
  const toast = useToast();
  const load = useCallback(() => void api.get<{ skills: Skill[] }>("/skills").then((r) => setList(r.skills), () => undefined), []);
  useEffect(load, [load]);
  const on = ids.flatMap((id) => list?.find((s) => s.id === id) ?? []);
  return {
    list, on, load, set: setIds, write: (skill) => setWriting({ skill }), remove: setLeaving,
    toggle: (s) => {
      const next = on.some((x) => x.id === s.id) ? on.filter((x) => x.id !== s.id) : [...on, s];
      if (next.length > MOST_ON) return toast(`A chat can have ${MOST_ON} skills at most. Switch one off first.`, true);
      const skills = next.map((x) => x.id);
      setIds(skills);
      if (chat !== null) saving.current = saving.current.then(() => api.put(`/chats/${chat}/skills`, { skills })).catch((e) => { setIds(ids); toast(errorText(e), true); });
    },
    ready: async (id, fresh) => {
      if (fresh && on.length) await api.put(`/chats/${id}/skills`, { skills: on.map((s) => s.id) });
      await saving.current;
    },
    dialogs: (
      <>
        {writing && (
          <SkillEditor title={writing.skill ? "Change the skill" : "New skill"} id={writing.skill?.id ?? null} first={writing.skill ? only(writing.skill) : EMPTY} onClose={() => setWriting(null)}
            onSave={async (draft) => { await (writing.skill ? api.put(`/skills/${writing.skill.id}`, draft) : api.post("/skills", draft)); load(); setWriting(null); toast("Your skill is saved."); }} />
        )}
        {leaving && (
          <Dialog title="Delete this skill?" onClose={() => setLeaving(null)}>
            <p className="long">“{leaving.name}” is deleted for good, with its earlier versions. Your chats and posts stay as they are.</p>
            <div className="actions"><Button onClick={() => setLeaving(null)}>Cancel</Button><Button kind="danger" busy={busy} onClick={() => void run(async () => { await api.delete(`/skills/${leaving.id}`); setIds(ids.filter((id) => id !== leaving.id)); load(); setLeaving(null); toast("Deleted."); })}>Delete skill</Button></div>
          </Dialog>
        )}
      </>
    ),
  };
}

/** Beside the model: all skills with a search, and what can be done with each. */
export function SkillsButton({ skills }: { skills: ChatSkills }) {
  const n = skills.on.length;
  return (
    <Menu className="chip-button skills-button" label={n ? `Skills, ${n} on in this chat` : "Skills"} button={<><Icon name="skill" /><span className="wide-only">Skills</span>{n > 0 && <span className="skills-on" aria-hidden>{n}</span>}<Icon name="down" /></>} groups={[]}>
      {(close) => <SkillChoice skills={skills} close={close} />}
    </Menu>
  );
}
function SkillChoice({ skills: { list, on, toggle, write, remove }, close }: { skills: ChatSkills; close: () => void }) {
  const [find, setFind] = useState("");
  const box = useRef<HTMLDivElement>(null);
  // The next time, the whole list is there again.
  useEffect(() => {
    const menu = box.current!.closest("[popover]")!, shut = (e: Event) => { if ((e as ToggleEvent).newState === "closed") setFind(""); };
    menu.addEventListener("toggle", shut);
    return () => menu.removeEventListener("toggle", shut);
  }, []);
  const then = (work: () => void) => () => { close(); work(); };
  const found = findSkills(list ?? [], find), full = (list?.length ?? 0) >= MOST_SKILLS;
  return (
    <div ref={box} className="skill-choice">
      {!!list?.length && <div className="find"><Icon name="search" /><input type="search" data-first aria-label="Find a skill" placeholder="Find a skill" value={find} onChange={(e) => setFind(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); if (found[0]) then(() => toggle(found[0]!))(); } }} /></div>}
      {list && !list.length && <p className="skill-none"><strong>You have no skills yet</strong><span className="muted">A skill is your own instruction for one kind of job. Write one here, or press Save as skill at the end of a chat that went well.</span></p>}
      {found.map((s) => {
        const is = on.some((x) => x.id === s.id);
        return (
          <div key={s.id} className="menu-row">
            <button type="button" className="menu-item" aria-current={is || undefined} title={s.about} onClick={then(() => toggle(s))}>
              <span className="grow"><span className="cut">{s.name}</span>{s.about && <span className="of muted cut">{s.about}</span>}</span>
              <span className="on">{is && <Icon name="check" />}</span>
            </button>
            <button type="button" className="icon-button" aria-label={`Edit ${s.name}`} title="Edit" onClick={then(() => write(s))}><Icon name="pen" /></button>
            <button type="button" className="icon-button" aria-label={`Delete ${s.name}`} title="Delete" onClick={then(() => remove(s))}><Icon name="bin" /></button>
          </div>
        );
      })}
      {!!list?.length && !found.length && <p className="menu-title">No skill has this name.</p>}
      <div className="menu-end">{full ? <p className="menu-title">You have {MOST_SKILLS} skills, which is the most.</p> : <button type="button" className="menu-item" onClick={then(() => write(null))}><Icon name="plus" /><span className="grow">New skill</span></button>}</div>
    </div>
  );
}

/** Above the words: what is on in this chat. One press switches it off. */
export function SkillLabels({ skills: { on, toggle } }: { skills: ChatSkills }) {
  if (!on.length) return null;
  return (
    <ul className="skill-labels" aria-label="Skills in this chat">
      {on.map((s) => <li key={s.id}><Icon name="skill" /><span className="cut" title={s.about || s.name}>{s.name}</span><button type="button" className="thing-off" aria-label={`Switch off the skill ${s.name}`} title="Switch off" onClick={() => toggle(s)}><Icon name="close" /></button></li>)}
    </ul>
  );
}

/** At the end of a chat: the assistant writes down what worked. */
export function SaveAsSkill({ skills: { list, on }, disabled, onPick }: { skills: ChatSkills; disabled: boolean; onPick: (s: Skill | null) => void }) {
  const mine = [...on, ...(list ?? []).filter((s) => !on.some((x) => x.id === s.id))];
  return (
    <Menu end disabled={disabled} className="chip-button save-skill" label="Save as skill" title="The assistant writes down what worked in this chat, for the next time" button={<><Icon name="keep" /><span className="wide-only">Save as skill</span></>} groups={[
      { title: "Write down what worked in this chat", items: mine.length >= MOST_SKILLS ? [] : [{ key: "new", label: "New skill", note: "You see it before it is saved", icon: "plus", pick: () => onPick(null) }] },
      ...(mine.length ? [{ title: "Or make one of yours better", items: mine.map((s) => ({ key: `${s.id}`, label: s.name, icon: "skill" as const, pick: () => onPick(s) })) }] : []),
    ]} />
  );
}

/** A text with what is new and what is gone. */
function Marks({ before, after }: { before: string; after: string }) {
  const list = useMemo(() => changes(before, after), [before, after]);
  return (
    <span className="marks">
      {list.map((p, i) => (p.kind === "same" ? <span key={i}>{p.text}</span> : p.kind === "new" ? <ins key={i}><span className="sr">New: </span>{p.text}</ins> : <del key={i}><span className="sr">Gone: </span>{p.text}</del>))}
    </span>
  );
}

/** A suggestion of the assistant in the chat. Nothing is saved before the owner presses Save. */
export function LiveSkill({ id, onSaved }: { id: number; onSaved: () => void }) {
  const { data: idea, error, set, reload } = useLoad(() => api.get<SkillIdea>(`/skill-ideas/${id}`), [id]);
  const [editing, setEditing] = useState(false);
  const [busy, run] = useAction();
  const toast = useToast();
  if (!idea) return error ? <p className="muted">{error}</p> : null;
  const { draft, now, status } = idea;
  if (status === "old" || status === "dropped") return <p className="muted">{status === "old" ? `An earlier suggestion for “${draft.name}”. There is a newer one further down.` : `The suggestion “${draft.name}” was put aside. Nothing was saved.`}</p>;
  const save = async (d: SkillDraft) => {
    // If the skill was changed somewhere else, the card shows the new differences.
    try { set(await api.post<SkillIdea>(`/skill-ideas/${id}/save`, { ...d, seen: now?.updatedAt ?? null })); } catch (e) { void reload(); throw e; }
    onSaved();
    setEditing(false);
    toast("Your skill is saved.");
  };
  const open = status === "waiting";
  return (
    <section className="card skill-idea" aria-label={`Skill ${draft.name}`}>
      <header><Icon name="skill" /><h3>{draft.name}</h3>{open ? <Badge tone="info">{now ? "Changes your skill" : "New skill"}</Badge> : <Badge tone="good">Saved</Badge>}</header>
      {idea.note && <p>{idea.note}</p>}
      {open ? (
        <>
          {now && now.name !== draft.name && <p className="help"><strong>Name:</strong> <Marks before={now.name} after={draft.name} /></p>}
          <p className="help"><strong>When it is used:</strong> <Marks before={now?.about ?? draft.about} after={draft.about} /></p>
          <div className="marked" tabIndex={0} role="group" aria-label={now ? "The skill, with the changes marked" : "The new skill"}>{now ? <Marks before={now.text} after={draft.text} /> : draft.text}</div>
          {now && <p className="help marked-key"><ins>New</ins><del>Gone</del><span>Everything else stays as it is.</span></p>}
          <div className="actions start">
            <Button kind="primary" busy={busy} onClick={() => void run(() => save(draft))}>Save</Button>
            <Button disabled={busy} onClick={() => setEditing(true)}>Edit first</Button>
            <Button kind="quiet" disabled={busy} onClick={() => void run(async () => set(await api.delete<SkillIdea>(`/skill-ideas/${id}`)))}>Do not save</Button>
          </div>
        </>
      ) : (
        <>
          <p className="help">Press Skills beside the model to use it in a chat.</p>
          {idea.back && <div className="actions start"><Button busy={busy} onClick={() => void run(async () => { set(await api.post<SkillIdea>(`/skill-ideas/${id}/back`)); onSaved(); toast("The previous version is back."); })}>Go back to the previous version</Button></div>}
        </>
      )}
      {editing && <SkillEditor title={now ? "Change the skill" : "New skill"} id={null} first={draft} onClose={() => setEditing(false)} onSave={save} />}
    </section>
  );
}

/** A message that begins with "/" shows the skills. The arrows and Enter choose one. */
export function useSlash(text: string, setText: (text: string) => void, { list, on, toggle, write }: ChatSkills): { keys: (e: KeyboardEvent) => boolean; field: object; list: ReactNode } {
  const [at, setAt] = useState(0);
  const [closed, setClosed] = useState(false);
  const id = useId();
  const typed = /^\/([^\n/]{0,60})$/.exec(text)?.[1];
  useEffect(() => { setAt(0); if (typed === undefined) setClosed(false); }, [typed]);
  const options = typed === undefined || closed || !list ? [] : [
    ...findSkills(list.filter((s) => !on.includes(s)), typed).slice(0, 8).map((s) => ({ key: `${s.id}`, name: s.name, note: s.about, pick: () => { setText(""); toggle(s); } })),
    ...(typed.trim() || list.length >= MOST_SKILLS ? [] : [{ key: "new", name: "New skill", note: list.length ? "" : "You have no skills yet", pick: () => { setText(""); write(null); } }]),
  ];
  const chosen = Math.min(at, options.length - 1);
  return {
    field: options.length ? { "aria-controls": id, "aria-activedescendant": `${id}-${chosen}` } : {},
    keys: (e) => {
      if (!options.length || e.nativeEvent.isComposing) return false;
      const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
      if (step) setAt((chosen + step + options.length) % options.length);
      else if ((e.key === "Enter" && !e.shiftKey) || e.key === "Tab") options[chosen]!.pick();
      else if (e.key === "Escape") setClosed(true);
      else return false;
      e.preventDefault();
      return true;
    },
    list: options.length > 0 && (
      <ul className="command-list slash" role="listbox" id={id} aria-label="Your skills">
        {options.map((o, i) => <li key={o.key} id={`${id}-${i}`} role="option" aria-selected={i === chosen} onMouseMove={() => setAt(i)} onMouseDown={(e) => e.preventDefault()} onClick={o.pick}><Icon name={o.key === "new" ? "plus" : "skill"} /><span className="slash-name">{o.name}</span><span className="muted slash-note">{o.note}</span></li>)}
      </ul>
    ),
  };
}
