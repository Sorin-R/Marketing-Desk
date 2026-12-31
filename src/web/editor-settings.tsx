/** Settings, Photo and video editor: which editor this business uses, and its key. */
import { type FormEvent, useState } from "react";
import { EDITOR_IDS, editorName, EDITORS, type EditorId, type EditorState, type EditorView, type Share } from "../shared/editor.ts";
import { api } from "./api.ts";
import { useApp } from "./app.tsx";
import { editorAddress, onComputer, whyNotHere } from "./editor-address.ts";
import { GUIDES } from "./editor-guides.tsx";
import { showMoment, showSize } from "./format.ts";
import { Link } from "./router.tsx";
import { Badge, Button, ConfirmButton, copyText, Field, Loading, Notice, useAction, useLoad, useToast } from "./ui.tsx";

const names = new Intl.ListFormat("en", { type: "conjunction" }).format(EDITOR_IDS.map((id) => EDITORS[id].name));

export function EditorSettings() {
  const { data: v, error, set } = useLoad(() => api.get<EditorView>("/editor"), []);
  const [picked, setPicked] = useState<EditorId | null>(null);
  const [busy, run] = useAction();
  const toast = useToast();
  if (!v) return <Loading error={error} />;
  const id = picked ?? v.used ?? (EDITOR_IDS.length === 1 ? EDITOR_IDS[0] : null);
  const choose = (next: EditorId) => {
    setPicked(next);
    // One that is not connected yet shows its steps first. Until then, the other one stays in use.
    if (v.editors[next].connected && v.used !== next) void run(async () => { set(await api.put<EditorView>("/editor", { editor: next })); toast(`“Edit” opens ${EDITORS[next].name} from now on.`); });
  };
  return (
    <>
      <section className="card" aria-labelledby="photo-editor">
        <h2 id="photo-editor">Photo and video editor</h2>
        <p>Press <strong>Edit</strong> on any photo or video on the pages <Link to="/pictures">Pictures</Link> and <Link to="/videos">Videos</Link>, or in a post. The app asks where you want to edit: in Marketing Desk, or in the editor that you connect here. It opens inside this app. The result is always a new file, and the original stays as it is.</p>
        <fieldset className="editor-choices" disabled={busy}>
          <legend>Which editor do you want to use?</legend>
          {EDITOR_IDS.map((e) => (
            <label key={e} className="editor-choice">
              <input type="radio" name="editor" checked={id === e} onChange={() => choose(e)} />
              <span>
                <span className="row"><strong>{EDITORS[e].name}</strong>{v.used === e ? <Badge tone="good">In use</Badge> : v.editors[e].connected ? <Badge tone="info">Connected</Badge> : <Badge tone="plain">Not connected</Badge>}</span>
                <span className="help">{EDITORS[e].about}</span>
              </span>
            </label>
          ))}
        </fieldset>
        <p className="help">{EDITOR_IDS.length === 1 ? `${names} is the first editor in this app. When others are added, you choose between them here.` : "You can connect several and change between them at any time. Each one keeps its own drafts."}</p>
      </section>
      {id && <Setup key={id} id={id} state={v.editors[id]} other={v.used && v.used !== id ? editorName(v.used) : null} onChange={set} />}
    </>
  );
}

/** The address of the key, when the editor cannot open with it. */
const wrongAddress = (s: EditorState, right: string | null): string | null => {
  const known = s.checked?.address;
  return !known || known === right || (!isSecureContext && onComputer(known)) ? null : known;
};
const CopyAddress = ({ text }: { text: string }) => {
  const [, run] = useAction();
  const toast = useToast();
  return <span className="copy-line"><code>{text}</code> <Button onClick={() => void run(async () => { await copyText(text); toast("Copied."); })}>Copy</Button></span>;
};

/** The chosen editor: its steps when it is new, and how it is doing when it is connected. */
function Setup({ id, state: s, other, onChange }: { id: EditorId; state: EditorState; other: string | null; onChange: (v: EditorView) => void }) {
  const [changing, setChanging] = useState(false);
  const [busy, run] = useAction();
  const toast = useToast();
  const { mode } = useApp().state;
  const { name, dashboard } = EDITORS[id], guide = GUIDES[id];
  const right = editorAddress(mode), elsewhere = whyNotHere(mode);
  /** A good key for another address does not open the editor, so it is not called working. */
  const tell = (v: EditorView, works: string) => { onChange(v); const other = wrongAddress(v.editors[id], right); toast(other ? `${name} knows this key, but it belongs to ${other}. This page says how to change that.` : works, !!other); };
  if (!s.connected || changing) return <Connect id={id} again={changing} other={other} right={right} elsewhere={elsewhere} onSaved={(v) => { setChanging(false); tell(v, elsewhere ? "The key works." : "The key works. You can edit photos and videos now."); }} onCancel={changing ? () => setChanging(false) : undefined} />;
  const c = s.checked;
  const wrong = wrongAddress(s, right);
  return (
    <section className="card" aria-labelledby="this-editor">
      <h2 id="this-editor">{name}</h2>
      {wrong ? (
        <Notice kind="warn" title="The editor cannot open at this address">
          {onComputer(wrong) && onComputer(location.origin) ? <>Your key of {name} belongs to <strong>{wrong}</strong>, and you have this app open at <strong>{location.origin}</strong>. Both are this computer, so simply open the app at <a href={wrong}>{wrong}</a>.</> : !right ? elsewhere : (
            <>
              <p>Your key of {name} belongs to <strong>{wrong}</strong>. Here it must belong to <strong>{right}</strong>, because each key works with one address only. You can change that:</p>
              <ol className="plain-steps">{guide.otherAddress.steps(<CopyAddress text={right} />, wrong).map((step, i) => <li key={i}>{step}</li>)}</ol>
              <p>{guide.otherAddress.both}</p>
            </>
          )}
        </Notice>
      ) : elsewhere ? <Notice title={`Connected with ${name}, but not for this device`}>{elsewhere}</Notice> : <Notice kind="good">Connected with {name}{s.since !== null && `, since ${showMoment(s.since)}`}.</Notice>}
      {c && (c.openings || c.videos || c.storage) && (
        <>
          <h3>Used this month{c.plan && <span className="muted"> (plan “{c.plan[0]!.toUpperCase() + c.plan.slice(1)}”)</span>}</h3>
          <ul className="shares">
            <Used label="Times the editor was opened" share={c.openings} />
            <Used label="Videos finished" share={c.videos} />
            <Used label="Room for drafts and videos" share={c.storage} show={showSize} />
          </ul>
          <p className="help">Checked {showMoment(c.at)}. {guide.usage}</p>
        </>
      )}
      <div className="actions start">
        <Button busy={busy} onClick={() => void run(async () => { tell(await api.post<EditorView>("/editor/test", { editor: id }), "The key works."); })}>Test</Button>
        <a className="button normal" href={dashboard} target="_blank" rel="noreferrer">Open the dashboard</a>
        <Button disabled={busy} onClick={() => setChanging(true)}>Use another key</Button>
        <ConfirmButton busy={busy} question={`Remove the key of ${name}? Your photos and videos in this app stay. ${guide.whenRemoved}`} confirm="Remove" onConfirm={() => void run(async () => onChange(await api.post<EditorView>("/editor/remove", { editor: id })))}>Remove</ConfirmButton>
      </div>
    </section>
  );
}

function Used({ label, share, show = String }: { label: string; share: Share | null; show?: (n: number) => string }) {
  if (!share) return null;
  const part = share.most > 0 ? Math.min(1, share.used / share.most) : 1;
  return (
    <li>
      <span>{label}</span><span className="value">{share.used === 0 ? "0" : show(share.used)} of {show(share.most)}</span>
      <span className="track" aria-hidden><i className={part >= 0.9 ? "full" : ""} style={{ width: `${part * 100}%` }} /></span>
    </li>
  );
}

function Connect({ id, again, other, right, elsewhere, onSaved, onCancel }: { id: EditorId; again: boolean; other: string | null; right: string | null; elsewhere: string | null; onSaved: (v: EditorView) => void; onCancel?: () => void }) {
  const [key, setKey] = useState("");
  const [busy, run] = useAction();
  const { name } = EDITORS[id], guide = GUIDES[id];
  const save = (e: FormEvent) => { e.preventDefault(); void run(async () => onSaved(await api.post<EditorView>("/editor", { editor: id, key }))); };
  return (
    <section className="card" aria-labelledby="this-editor">
      <h2 id="this-editor">{again ? `Use another key for ${name}` : `Set up ${name}`}</h2>
      {elsewhere && <Notice kind="warn" title="The editor does not open on this device">{elsewhere}{right && " You can set it up here, with the address of that computer."}</Notice>}
      <p>{guide.needs}</p>
      <ol className="plain-steps">{guide.steps(right ? <CopyAddress text={right} /> : <strong>the one of this app, with https</strong>).map((step, i) => <li key={i}>{step}</li>)}</ol>
      <form onSubmit={save}>
        <Field label={`Key from ${name}`} help={`It is stored locked in this app, and is used only for this business. Saving it also tests it.${other ? ` Until then, “Edit” opens ${other}.` : ""}`}>{(p) => <input {...p} type="password" required autoComplete="off" spellCheck={false} value={key} onChange={(e) => setKey(e.target.value)} />}</Field>
        <div className="actions start"><Button type="submit" kind="primary" busy={busy} disabled={!key.trim()}>Save and test</Button>{onCancel && <Button disabled={busy} onClick={onCancel}>Cancel</Button>}</div>
      </form>
      <details>
        <summary>What goes to {name}?</summary>
        <ul>{guide.sent.map((x, i) => <li key={i}>{x}</li>)}</ul>
      </details>
    </section>
  );
}
