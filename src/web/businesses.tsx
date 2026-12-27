import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { type Content, describeContent, isEmpty } from "../shared/move.ts";
import type { BusinessView } from "../shared/types.ts";
import { api } from "./api.ts";
import type { AppState } from "./app.tsx";
import { address, here } from "./here.ts";
import { Icon } from "./icons.tsx";
import { Gate } from "./pages/Welcome.tsx";
import { Button, Dialog, Field, Loading, Notice, useAction, useLoad } from "./ui.tsx";

const SEARCH_FROM = 9;
/** "Corner Kitchen" is CK. */
const initials = (name: string) => name.trim().split(/\s+/).slice(0, 2).map((w) => [...w][0] ?? "").join("").toUpperCase();

/** Shows whose data is on the screen, and leads to the other businesses. They are real links, so one can also be opened in a second tab. */
export function Switcher({ list, onOpen }: { list: BusinessView[]; onOpen: () => void }) {
  const id = useId();
  const menu = useRef<HTMLDivElement>(null);
  const [adding, setAdding] = useState(false);
  const [find, setFind] = useState("");
  const mine = list.find((b) => b.id === here());
  const others = list.filter((b) => b.id !== here());
  const calls = others.some((b) => b.waiting || b.problems);
  const found = list.filter((b) => b.name.toLowerCase().includes(find.trim().toLowerCase()));
  const place = (button: HTMLElement) => {
    const r = button.getBoundingClientRect();
    menu.current!.style.top = `${r.bottom + 6}px`;
    menu.current!.style.left = `${r.left}px`;
    onOpen();
  };
  return (
    <>
      <button type="button" className="switcher" popoverTarget={id} onClick={(e) => place(e.currentTarget)}>
        <span className="mono" aria-hidden>{initials(mine?.name ?? "")}</span><span className="sr">Business: </span><strong>{mine?.name}</strong>
        {calls && <span className="calls"><span className="sr">Another business needs you.</span></span>}
        <Icon name="updown" />
      </button>
      <div ref={menu} id={id} popover="auto" className="businesses">
        {list.length >= SEARCH_FROM && <input type="search" aria-label="Find a business" placeholder="Find a business" value={find} onChange={(e) => setFind(e.target.value)} />}
        <ul>
          {found.map((b) => (
            <li key={b.id}>
              <a href={address("/", b.id)} aria-current={b.id === here() ? "true" : undefined} onClick={(e) => { if (b.id === here() && !e.ctrlKey && !e.metaKey) { e.preventDefault(); menu.current!.hidePopover(); } }}>
                <span className="name">{b.name}</span>
                {b.problems > 0 && <span className="badge bad">Needs you</span>}
                {b.waiting > 0 && <span className="badge info">{b.waiting} to approve</span>}
              </a>
            </li>
          ))}
          {!found.length && <li className="muted">No business has this name.</li>}
        </ul>
        <button type="button" className="plain add-business" onClick={() => { menu.current!.hidePopover(); setAdding(true); }}>+ Add a business</button>
      </div>
      {adding && <AddBusiness onClose={() => setAdding(false)} />}
    </>
  );
}

function AddBusiness({ onClose }: { onClose: () => void }) {
  const [name, setName] = useState("");
  const [busy, run] = useAction();
  const field = useRef<HTMLInputElement>(null);
  // A window that opens gives the first button the focus, and that is the one to close it.
  useEffect(() => field.current?.focus(), []);
  const add = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      const { id } = await api.post<{ id: string }>("/businesses", { name, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone });
      location.assign(address("/", id));
    });
  };
  return (
    <Dialog title="Add a business" onClose={onClose}>
      <form onSubmit={add}>
        <p>It starts empty, with its own channels, posts, contacts and settings. Nothing is copied from your other businesses. Only your AI models work for all of them.</p>
        <Field label="Name of the business">{(p) => <input {...p} ref={field} required maxLength={200} value={name} onChange={(e) => setName(e.target.value)} />}</Field>
        <div className="actions"><Button onClick={onClose}>Cancel</Button><Button kind="primary" type="submit" busy={busy}>Add</Button></div>
      </form>
    </Dialog>
  );
}

/** At the end of the Business page. */
export function DeleteBusiness({ name }: { name: string }) {
  const [open, setOpen] = useState(false);
  return (
    <section className="card" aria-labelledby="delete-business">
      <h2 id="delete-business">Delete this business</h2>
      <p>This deletes {name} and everything that belongs to it from this app. Your other businesses and your AI models stay as they are.</p>
      <div className="actions start"><Button kind="danger" onClick={() => setOpen(true)}>Delete this business</Button></div>
      {open && <SureToDelete name={name} onClose={() => setOpen(false)} />}
    </section>
  );
}

function SureToDelete({ name, onClose }: { name: string; onClose: () => void }) {
  const { data, error } = useLoad(() => api.get<{ holds: Content; waiting: number }>(`/businesses/${here()}`), []);
  const [password, setPassword] = useState("");
  const [busy, run] = useAction();
  const remove = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      await api.post(`/businesses/${here()}/delete`, { password });
      location.assign("/");
    });
  };
  if (!data) return <Dialog title={`Delete ${name}?`} onClose={onClose}><Loading error={error} /></Dialog>;
  return (
    <Dialog title={`Delete ${name}?`} onClose={onClose}>
      <form onSubmit={remove}>
        <Notice kind="bad" title="This cannot be undone">{`This deletes ${isEmpty(data.holds) ? "its settings" : `${describeContent(data.holds)}, with all numbers, comments, emails and settings`}. The keys of its channels are deleted too.`}</Notice>
        <ul>
          {data.waiting > 0 && <li><strong>{data.waiting === 1 ? "One planned post does" : `${data.waiting} planned posts do`} not go out any more.</strong></li>}
          <li>What is already published stays online. Delete it on the Posts page first if it should go.</li>
        </ul>
        <Field label="Your password">{(p) => <input {...p} type="password" required autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />}</Field>
        <div className="actions"><Button onClick={onClose}>Cancel</Button><Button kind="danger" type="submit" busy={busy}>Delete for ever</Button></div>
      </form>
    </Dialog>
  );
}

/** An old link, or a business that was deleted in another tab. */
export const Gone = ({ state }: { state: AppState }) => (
  <Gate state={state} title="This business is not here any more">
    <p>It was deleted, or the link is not complete. Open another one:</p>
    <ul className="list">{state.businesses!.map((b) => <li key={b.id}><a href={address("/", b.id)}>{b.name}</a></li>)}</ul>
  </Gate>
);
