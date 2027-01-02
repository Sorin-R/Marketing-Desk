/** The settings that a post has on one network only: as fields, as a list of what counts, and as the usual choices of a channel. */
import { type ReactNode, useEffect, useState } from "react";
import { captionsIn } from "../shared/captions.ts";
import { cleanOptions, describeOptions, fieldsFor, type Has, type Hint, OPTIONS, type OptionField, type Options, type OptionValue, settleOptions } from "../shared/options.ts";
import type { Shape } from "../shared/pictures.ts";
import type { Account, MediaItem, Target } from "../shared/types.ts";
import { api, errorText } from "./api.ts";
import { useApp } from "./app.tsx";
import { FILM_SHAPES } from "./film-shape.tsx";
import { showLocal } from "./format.ts";
import { showTime } from "./moments.tsx";
import { mediaUrl } from "./posts.tsx";
import { SubtitlesDialog } from "./said.tsx";
import { Button, Dialog, Field, useAction, useToast } from "./ui.tsx";
import { UploadButton } from "./uploads.tsx";

export type Patch = Record<string, OptionValue | undefined>;
/** The settings after a change. A setting that is taken away follows the channel again. */
export const patched = (own: Options | null, patch: Patch): Options | null => {
  const next = Object.fromEntries(Object.entries({ ...own, ...patch }).filter(([, v]) => v !== undefined)) as Options;
  return Object.keys(next).length ? next : null;
};
/** For a copy of a post. Its days and times are over. */
export const forCopy = (network: string, own: Options | null): Options | null =>
  patched(own, Object.fromEntries((OPTIONS[network] ?? []).filter((f) => f.type === "time").map((f) => [f.key, undefined])));
/** What the form of a setting does not allow. The server says the same when the post is saved. */
export function formProblem(network: string, own: Options | null): string | null {
  try { cleanOptions(network, own); return null; } catch (e) { return errorText(e); }
}

type Choices = { value: string; label: string }[];
const known = new Map<string, Promise<Choices>>();
/** The boards, playlists or categories of a channel. They are asked for once, and again when somebody wants to. */
function useChoices(account: number | null, what: string | undefined): { list: Choices | null; error: string | null; again: () => void } {
  const [list, setList] = useState<Choices | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    if (account === null || !what) return;
    let gone = false;
    const key = `${account}/${what}`;
    if (turn) known.delete(key);
    if (!known.has(key)) known.set(key, api.get<Choices>(`/accounts/${account}/choices/${what}`));
    setError(null);
    known.get(key)!.then((l) => { if (!gone) setList(l); }, (e: unknown) => { known.delete(key); if (!gone) setError(errorText(e)); });
    return () => void (gone = true);
  }, [account, what, turn]);
  return { list, error, again: () => setTurn((n) => n + 1) };
}

const join = (v: OptionValue | undefined) => (Array.isArray(v) ? v.join(", ") : "");
function ListInput({ value, onChange, ...rest }: { id: string; value: string[]; placeholder?: string; onChange: (v: string[]) => void }) {
  const cut = (s: string) => s.split(",").map((x) => x.trim()).filter(Boolean);
  const [text, setText] = useState(join(value));
  // While somebody types, the comma at the end stays. When the list comes from elsewhere, it is shown.
  const shown = JSON.stringify(cut(text)) === JSON.stringify(value) ? text : join(value);
  return <input {...rest} value={shown} onChange={(e) => { setText(e.target.value); onChange(cut(e.target.value)); }} />;
}

function Answers({ f, value, onChange }: { f: OptionField; value: string[]; onChange: (v: string[]) => void }) {
  const [open, setOpen] = useState(value.length > 0);
  const [rows, setRows] = useState<string[]>(() => [...value, "", ""].slice(0, Math.max(2, value.length)));
  if (!open) return <div className="field"><span className="label">Poll</span><div className="actions start"><Button onClick={() => setOpen(true)}>Add a poll</Button></div><p className="help">{f.help}</p></div>;
  const change = (next: string[]) => { setRows(next); onChange(next.map((r) => r.trim()).filter(Boolean)); };
  return (
    <fieldset className="poll"><legend>{f.label}</legend>
      {rows.map((r, i) => <input key={i} aria-label={`Answer ${i + 1}`} placeholder={`Answer ${i + 1}`} value={r} maxLength={f.max} onChange={(e) => change(rows.map((x, n) => (n === i ? e.target.value : x)))} />)}
      <div className="actions start">
        {rows.length < f.most! && <Button kind="quiet" onClick={() => setRows([...rows, ""])}>One more answer</Button>}
        <Button kind="quiet" onClick={() => { change(["", ""]); setOpen(false); }}>Remove the poll</Button>
      </div>
      <p className="help">{f.help}</p>
    </fieldset>
  );
}

function Captions({ f, value, onChange, cannot, film }: { f: OptionField; value: string; onChange: (v: string) => void; cannot?: string; film: MediaItem | null }) {
  const [asking, setAsking] = useState(false);
  const [busy, run] = useAction();
  const count = value ? captionsIn(value).length : 0;
  const take = (files: FileList | null) => { const file = files?.[0]; if (file) void run(async () => { if (file.size > 400_000) throw new Error("This file is too large for subtitles."); onChange(await file.text()); }); };
  return (
    <div className="field"><span className="label">{f.label}</span>
      <div className="actions start">
        {film && <Button onClick={() => setAsking(true)}>Take them from the sound</Button>}
        <UploadButton busy={busy} step="" many={false} accept=".srt,.vtt" onFiles={take}>{value ? "Choose another file" : "Choose a file"}</UploadButton>
        {value !== "" && <><span className="muted">{count} {count === 1 ? "line" : "lines"}</span><Button kind="quiet" onClick={() => onChange("")}>Remove</Button></>}
      </div>
      <p className={cannot ? "help warn-text" : "help"}>{cannot ? cannot.replace(/^./u, (c) => c.toUpperCase()) : f.help}</p>
      {asking && film && <SubtitlesDialog item={film} onClose={() => setAsking(false)} onUse={(srt) => { setAsking(false); onChange(srt); }} />}
    </div>
  );
}

function Paper({ f, value, name, onChange }: { f: OptionField; value: number | null; name: string; onChange: (m: MediaItem | null) => void }) {
  const [busy, run] = useAction();
  const take = (files: FileList | null) => {
    const file = files?.[0];
    if (file) void run(async () => { const form = new FormData(); form.set("file", file); onChange(await api.post<MediaItem>("/papers", form)); });
  };
  return (
    <div className="field"><span className="label">{f.label}</span>
      <div className="actions start">
        {value !== null && <a href={mediaUrl({ id: value })} download>{name}</a>}
        <UploadButton busy={busy} step="" many={false} accept="application/pdf,.pdf" onFiles={take}>{value === null ? "Choose a PDF" : "Choose another PDF"}</UploadButton>
        {value !== null && <Button kind="quiet" onClick={() => onChange(null)}>Remove</Button>}
      </div>
      <p className="help">{f.help}</p>
    </div>
  );
}

function One({ f, network, account, values, set, usual, special }: { f: OptionField; network: string; account: Account | null; values: Options; set: (patch: Patch) => void; /** The page with the usual choices has no post. */ usual: boolean; special?: Special }) {
  const v = values[f.key];
  const asked = useChoices(account?.id ?? null, f.from);
  const text = typeof v === "string" ? v : "";
  const problem = formProblem(network, v === undefined ? null : { [f.key]: v }) ?? undefined;
  const error = problem?.replace(`${f.label}: `, "").replace(/^./, (c) => c.toUpperCase());
  const waits = asked.error ? <>{asked.error} <button type="button" className="link" onClick={asked.again}>Try again</button></> : undefined;
  switch (f.type) {
    case "check": return <div className="field"><label className="choice"><input type="checkbox" checked={v === true} onChange={(e) => set({ [f.key]: e.target.checked })} /> {f.label}</label>{f.help && <p className="help">{f.help}</p>}</div>;
    case "select": {
      const list = f.from && asked.list?.length ? asked.list : (f.options ?? []);
      const name = values[`${f.key}Name`];
      const pick = (value: string) => { const label = list.find((o) => o.value === value)?.label; set({ [f.key]: value, ...(f.from && { [`${f.key}Name`]: label ?? "" }) }); };
      return (
        <Field label={f.label} help={waits ?? f.help} error={error}>{(p) => (
          <select {...p} value={text} onChange={(e) => pick(e.target.value)}>
            {!list.some((o) => o.value === "") && (f.value === undefined || !text) && <option value="">{f.from && !asked.list && !asked.error && !f.options ? "Loading…" : usual ? "No usual choice" : f.key === "language" ? "Not said" : f.from === "playlists" ? "None" : "Choose"}</option>}
            {text !== "" && !list.some((o) => o.value === text) && <option value={text}>{typeof name === "string" && name ? name : text}</option>}
            {list.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        )}</Field>
      );
    }
    case "many": {
      const on = Array.isArray(v) ? v : [];
      const change = (value: string) => { const next = on.includes(value) ? on.filter((x) => x !== value) : [...on, value]; set({ [f.key]: next, [`${f.key}Name`]: next.map((x) => asked.list?.find((o) => o.value === x)?.label ?? x).join(", ") }); };
      return (
        <fieldset className="tick-list"><legend>{f.label}</legend>
          {asked.list?.map((o) => <label key={o.value} className="choice"><input type="checkbox" checked={on.includes(o.value)} onChange={() => change(o.value)} /> {o.label}</label>)}
          {!asked.list && <p className="help">{waits ?? "Loading…"}</p>}
          {asked.list?.length === 0 && <p className="help">There are none.</p>}
        </fieldset>
      );
    }
    case "text": case "link": return <Field label={f.label} help={f.help} error={error}>{(p) => <input {...p} type={f.type === "link" ? "url" : "text"} value={text} maxLength={f.max} placeholder={f.placeholder} onChange={(e) => set({ [f.key]: e.target.value })} />}</Field>;
    case "long": return <Field label={f.label} help={f.help} error={error}>{(p) => <textarea {...p} rows={3} value={text} maxLength={f.max} onChange={(e) => set({ [f.key]: e.target.value })} />}</Field>;
    case "time": return <Field label={f.label} help={f.help} error={text ? error : undefined}>{(p) => <input {...p} type="datetime-local" value={text} onChange={(e) => set({ [f.key]: e.target.value.slice(0, 16) })} />}</Field>;
    case "list": {
      const list = Array.isArray(v) ? v : [];
      if (f.key === "poll") return <Answers f={f} value={list} onChange={(next) => set({ poll: next })} />;
      return <Field label={f.label} help={`${f.help ?? ""} Put a comma between them.`.trim()} error={error}>{(p) => <ListInput {...p} value={list} placeholder={f.placeholder} onChange={(next) => set({ [f.key]: next })} />}</Field>;
    }
    case "captions": return <Captions f={f} value={text} film={special?.film ?? null} cannot={account?.cannot.captions} onChange={(next) => set({ [f.key]: next })} />;
    case "shape": return (
      <Field label={f.label} help="Without a choice, the app takes the version that suits the network best.">{(p) => (
        <select {...p} value={text} onChange={(e) => { set({ [f.key]: e.target.value }); if (e.target.value && e.target.value !== "same") special?.shape(e.target.value as Shape); }}>
          <option value="">Let the app choose</option><option value="same">As it was filmed</option>{FILM_SHAPES.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
      )}</Field>
    );
    case "paper": return <Paper f={f} value={typeof v === "number" ? v : null} name={special?.paperName ?? "Your PDF"} onChange={(m) => special?.paper(m)} />;
    case "cover": case "moment": {
      const has = typeof v === "number";
      return (
        <div className="field"><span className="label">{f.label}</span>
          <div className="cover-now">
            {has && f.type === "cover" && <img src={mediaUrl({ id: v })} alt="The cover that you chose" />}
            {has && f.type === "moment" && <span className="muted">The moment at {showTime(v)}</span>}
            <Button onClick={() => special?.cover()}>{has ? "Change the cover" : "Choose a cover"}</Button>
            {has && <Button kind="quiet" onClick={() => set({ [f.key]: undefined })}>Remove</Button>}
          </div>
          {f.help && <p className="help">{f.help}</p>}
        </div>
      );
    }
    default: return null;
  }
}

interface Special { /** The video of the post. */ film: MediaItem | null; cover: () => void; shape: (to: Shape) => void; paper: (m: MediaItem | null) => void; paperName: string | null }

/** The settings of a post on one channel. The rare ones wait behind one press. */
export function OptionFields({ network, account, settled, has, own, set, special }: { network: string; account: Account; settled: Options; has: Has; own: Options | null; set: (patch: Patch) => void; special: Special }) {
  const fields = fieldsFor(network, settled, has);
  const [often, rare] = [fields.filter((f) => !f.rare), fields.filter((f) => f.rare)];
  const draw = (f: OptionField): ReactNode => <One key={f.key} f={f} network={network} account={account} values={settled} set={set} usual={false} special={special} />;
  return (
    <div className="options">
      <div className="form-grid">{often.map(draw)}</div>
      {rare.length > 0 && <details open={rare.some((f) => own?.[f.key] !== undefined) || undefined}><summary>More settings ({rare.length})</summary><div className="form-grid">{rare.map(draw)}</div></details>}
    </div>
  );
}

const KINDS: Has[] = [
  { kind: "video", count: 1, seconds: 30, width: 1080, height: 1920 }, { kind: "pictures", count: 1, seconds: null, width: 1080, height: 1080 }, { kind: "text", count: 0, seconds: null, width: null, height: null },
];
/** The settings of which a channel can have usual ones. */
const usualFields = (network: string, values: Options) => (OPTIONS[network] ?? []).filter((f) => f.usual && KINDS.some((has) => !f.when || f.when({ ...settleOptions(network, values, null, has), ...values }, has)));
export const hasUsual = (network: string) => (OPTIONS[network] ?? []).some((f) => f.usual);

/** Settings that this post has, but the channel does not have yet. */
export const newUsual = (account: Account, own: Options | null): Options =>
  Object.fromEntries((OPTIONS[account.network] ?? []).filter((f) => f.usual && own?.[f.key] !== undefined && JSON.stringify(own[f.key]) !== JSON.stringify(account.usual[f.key] ?? f.value)).flatMap((f) => [[f.key, own![f.key]!], ...(own![`${f.key}Name`] === undefined ? [] : [[`${f.key}Name`, own![`${f.key}Name`]!]])])) as Options;

/** On the page Channels: what new posts on this channel start with. */
export function UsualDialog({ account, name, onClose }: { account: Account; name: string; onClose: () => void }) {
  const { reload } = useApp();
  const [values, setValues] = useState<Options>(() => ({ ...Object.fromEntries((OPTIONS[account.network] ?? []).flatMap((f) => (f.usual && f.value !== undefined ? [[f.key, f.value]] : []))), ...account.usual }));
  const [busy, run] = useAction();
  const toast = useToast();
  const save = () => void run(async () => {
    await api.put(`/accounts/${account.id}/usual`, values);
    await reload();
    toast("Saved. New posts start with these settings.");
    onClose();
  });
  return (
    <Dialog title={`Usual settings for ${name}`} onClose={onClose} wide>
      <p>New posts on {account.label} start with these settings. In each post, you can still choose something else. Posts that you approved already stay as they are.</p>
      <div className="options"><div className="form-grid">{usualFields(account.network, values).map((f) => <One key={f.key} f={f} network={account.network} account={account} values={values} set={(patch) => setValues((v) => patched(v, patch) ?? {})} usual />)}</div></div>
      <div className="actions"><Button onClick={onClose}>Cancel</Button><Button kind="primary" busy={busy} onClick={save}>Save</Button></div>
    </Dialog>
  );
}

/** The settings of a channel in words, for the last look and for posts that went out. */
export function OptionLines({ target: t, has }: { target: Pick<Target, "network" | "settled">; has: Has }) {
  const lines = describeOptions(t.network, t.settled, has, (local) => showLocal(local));
  if (!lines.length) return null;
  return <dl className="facts option-lines">{lines.map((l) => <div key={l.label}><dt>{l.label}</dt><dd>{l.value}</dd></div>)}</dl>;
}

export interface Checked { key: string; name: string; by: "app" | "hand"; problems: string[]; hints: Hint[]; /** What it gets. One cover or shape cannot serve two videos. */ files?: { id: number; mime: string }[] }
/** Beside the post: is it ready for each channel, and what can one press put right? A tip that several channels share stands there once. */
export function ChannelChecks({ list, current, onOpen, onFix }: { list: Checked[]; current: string; onOpen: (key: string) => void; onFix: (key: string, fix: NonNullable<Hint["fix"]>) => void }) {
  const say = (c: Checked, problem: string) => problem.replace(`${c.name}: `, "");
  const wrong = (c: Checked, h: Hint) => c.problems.some((p) => say(c, p) === h.say);
  const tips = [...Map.groupBy(list.flatMap((c) => c.hints.flatMap((h) => (h.fix && !wrong(c, h) ? [{ c, h, fix: h.fix }] : []))), ({ c, fix }) => `${fix.do}/${fix.shape ?? ""}/${fix.do === "ai" ? "" : ((c.files?.find((f) => f.mime.startsWith("video/")) ?? c.files?.[0])?.id ?? "")}`).values()];
  return (
    <>
      <ul className="channel-checks">
        {list.map((c) => {
          const lines = [...c.problems.map((p) => ({ text: say(c, p), bad: true, fix: c.hints.find((h) => h.say === say(c, p))?.fix })), ...c.hints.filter((h) => !h.fix).map((h) => ({ text: h.say, bad: false, fix: undefined }))];
          return (
            <li key={c.key} className={c.problems.length ? "bad" : ""}>
              <button type="button" className="plain check-name" aria-current={current === c.key || undefined} onClick={() => onOpen(c.key)}><i aria-hidden /><span className="grow">{c.name}</span><span className="muted">{c.problems.length ? "Not ready" : c.by === "hand" ? "By hand" : "Ready"}</span></button>
              {lines.length > 0 && <ul>{lines.map((l) => <li key={l.text} className={l.bad ? "bad-text" : "muted"}>{l.text[0]!.toUpperCase()}{l.text.slice(1)}{l.fix && <> <button type="button" className="link" onClick={() => onFix(c.key, l.fix!)}>{l.fix.label}</button></>}</li>)}</ul>}
            </li>
          );
        })}
      </ul>
      {tips.map((g) => {
        const { c, h, fix } = g[0]!;
        const names = g.map((x) => x.c.name).join(", ");
        return <p key={`${fix.do}/${fix.shape}/${c.key}`} className="help">{g.length === 1 ? (h.say.includes(c.name) ? h.say : `${c.name}: ${h.say}`) : fix.do === "cover" ? `No cover yet: ${names}.` : fix.do === "ai" ? `Not everything is filled in yet: ${names}.` : `Better ${fix.shape === "story" ? "upright" : "in another shape"}: ${names}.`} <button type="button" className="link" onClick={() => onFix((g.find((x) => x.c.key === current) ?? g[0]!).c.key, fix)}>{fix.do === "cover" && g.length > 1 ? "Make one for all" : fix.label}</button></p>;
      })}
    </>
  );
}
