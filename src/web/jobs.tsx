/** Settings, AI models: which AI makes videos, music and voices. */
import { useState } from "react";
import type { ShotView, TuneView } from "../shared/shots.ts";
import type { VoiceSetup } from "../shared/videos.ts";
import { api, errorText } from "./api.ts";
import { useApp } from "./app.tsx";
import { cents } from "./pictures.tsx";
import { Link } from "./router.tsx";
import { Button, ConfirmButton, Dialog, Field, Loading, Notice, useAction, useLoad, useToast } from "./ui.tsx";

const quality = (m: { sound: boolean | null }) => (m.sound ? "with sound" : m.sound === false ? "without sound" : "");

export function VideoJob({ onSpent }: { onSpent: () => void }) {
  const { connections } = useApp();
  const { data, error, set, reload } = useLoad(() => api.get<ShotView>("/shots"), [connections]);
  const [busy, run] = useAction();
  const [joining, setJoining] = useState(false);
  const [result, setResult] = useState<{ model: string; seconds: number; size: string; price: number } | string | null>(null);
  const [testing, setTesting] = useState(false);
  const toast = useToast();
  if (!data) return error ? <Loading error={error} /> : null;
  const s = data.setup, house = data.makers.find((m) => m.provider === "higgsfield");
  const choose = (input: { connectionId: number; model?: string }) => void run(async () => { setResult(null); set(await api.put<ShotView>("/shots/setup", input)); });
  const test = async () => {
    setTesting(true);
    setResult(null);
    try { setResult(await api.post("/shots/test")); await reload(); } catch (e) { setResult(errorText(e)); }
    setTesting(false);
  };
  return (
    <div className="card form-grid" id="videos-ai">
      <h3 className="wide">Videos</h3>
      {!data.makers.length && <p className="wide">To make videos with AI, add Google Gemini or OpenRouter above, with an API key, or connect Higgsfield here.</p>}
      {data.problem && <div className="wide"><Notice kind="bad">{data.problem}</Notice></div>}
      {data.makers.length > 0 && (
        <>
          <Field label="Made with">{(p) => (
            <select {...p} value={s?.connectionId ?? ""} disabled={busy} onChange={(e) => choose({ connectionId: +e.target.value })}>
              {!s && <option value="">Choose one</option>}
              {data.makers.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
            </select>
          )}</Field>
          {s && <Field label="Video model" help="You see the price of each video before you order it.">{(p) => (
            <select {...p} value={s.model.id} disabled={busy} onChange={(e) => choose({ connectionId: s.connectionId, model: e.target.value })}>
              {data.models.map((m) => <option key={m.id} value={m.id}>{m.name}{quality(m) && ` (${quality(m)})`}</option>)}
            </select>
          )}</Field>}
          <Limit key={String(data.limit)} limit={data.limit} spent={data.spent} onSaved={() => { void reload(); onSpent(); }} />
          <div className="wide actions start"><Button busy={testing} disabled={busy} onClick={() => void test()}>{testing ? "Asking" : "Test"}</Button><span className="muted">Free. It checks the key and asks for a price. No video is made.</span></div>
          {typeof result === "string" && <div className="wide"><Notice kind="bad">{result}</Notice></div>}
          {result !== null && typeof result === "object" && <div className="wide"><Notice kind="good">The key works. For example, {result.seconds} seconds in {result.size} with {result.model} cost about {cents(result.price)}. Make your first video on the page <Link to="/videos">Videos</Link>.</Notice></div>}
        </>
      )}
      {s?.provider === "openrouter" && <p className="wide help">Models that do not say their price before you order are not in this list.</p>}
      <div className="wide">
        {house ? (
          <>
            <p className="help">Higgsfield may use your texts, photos and videos to train its AI. Its website has a setting against this for finished videos. Your money there runs out one year after you added it.</p>
            <div className="actions start">
              <Button disabled={busy} onClick={() => setJoining(true)}>Change the Higgsfield key</Button>
              <ConfirmButton busy={busy} question="Remove Higgsfield for all your businesses? Its saved key is deleted. Finished videos stay. A video that is still being made there would be lost." confirm="Remove" onConfirm={() => void run(async () => { await api.delete(`/llm/connections/${house.id}`); setResult(null); await reload(); })}>Remove Higgsfield</ConfirmButton>
            </div>
          </>
        ) : <div className="actions start"><Button disabled={busy} onClick={() => setJoining(true)}>Connect Higgsfield</Button><span className="muted">Kling, Seedance, Wan and MiniMax, paid with money that you add there.</span></div>}
      </div>
      {joining && <JoinHiggsfield onClose={() => setJoining(false)} onDone={(v) => { set(v); setResult(null); setJoining(false); toast("Higgsfield is connected and makes your videos now."); }} />}
    </div>
  );
}

function Limit({ limit, spent, onSaved }: { limit: number | null; spent: number; onSaved: () => void }) {
  const [text, setText] = useState(limit === null ? "" : String(limit));
  const [busy, run] = useAction();
  const toast = useToast();
  const value = text.trim() === "" ? null : Number(text), fine = value === null || (Number.isFinite(value) && value >= 0 && value <= 100_000);
  return (
    <form onSubmit={(e) => { e.preventDefault(); void run(async () => { await api.put("/shots/limit", { limit: value }); toast("Saved."); onSaved(); }); }}>
      <Field label="At most each month, in US dollars" help={`Used this month: ${cents(spent)}, for all businesses together. Empty means no limit.`} error={fine ? undefined : "Enter a number, such as 10."}>
        {(p) => <div className="row slide"><input {...p} type="number" min={0} step="any" inputMode="decimal" value={text} onChange={(e) => setText(e.target.value)} />{value !== limit && <Button type="submit" busy={busy} disabled={!fine}>Save</Button>}</div>}
      </Field>
    </form>
  );
}

function JoinHiggsfield({ onClose, onDone }: { onClose: () => void; onDone: (v: ShotView) => void }) {
  const [id, setId] = useState("");
  const [secret, setSecret] = useState("");
  const [busy, run] = useAction();
  return (
    <Dialog title="Connect Higgsfield" onClose={onClose}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); void run(async () => onDone(await api.post<ShotView>("/shots/higgsfield", { id, secret }))); }}>
        <ol>
          <li>Open <a href="https://open.higgsfield.ai" target="_blank" rel="noreferrer">open.higgsfield.ai</a> and sign in.</li>
          <li>Add some money to your balance there. A plan for the normal website does not count here.</li>
          <li>Create an API key. It has two parts. Copy both into this window.</li>
        </ol>
        <Field label="Key ID">{(p) => <input {...p} type="password" autoComplete="off" value={id} onChange={(e) => setId(e.target.value)} />}</Field>
        <Field label="Secret">{(p) => <input {...p} type="password" autoComplete="off" value={secret} onChange={(e) => setSecret(e.target.value)} />}</Field>
        <Notice kind="warn">Higgsfield may use your texts, photos and videos to train its AI. Do not send photos that must stay private.</Notice>
        <div className="actions"><Button onClick={onClose}>Cancel</Button><Button kind="primary" type="submit" busy={busy} disabled={!id.trim() || !secret.trim()}>Check and save</Button></div>
      </form>
    </Dialog>
  );
}

export function VoiceJob({ voice }: { voice: string }) {
  const { connections, reload } = useApp();
  const { data } = useLoad(() => api.get<VoiceSetup[]>("/videos/voices"), [connections]);
  const [busy, run] = useAction();
  if (!data) return null;
  const now = data.find((v) => v.speakers.some((s) => s.id === voice)) ?? data[0];
  return (
    <div className="card form-grid">
      <h3 className="wide">Voice</h3>
      {!now ? <p className="wide">For a computer voice in your videos, add an AI from OpenAI or Google Gemini above, with an API key.</p> : (
        <Field label="Usual voice" wide help={`For new videos. About ${cents(now.perMinute)} for a minute with ${now.label}. You can choose another one in each video.`}>{(p) => (
          <select {...p} value={data.some((v) => v.speakers.some((s) => s.id === voice)) ? voice : ""} disabled={busy} onChange={(e) => void run(async () => { await api.put("/voice", { voice: e.target.value }); await reload(); })}>
            <option value="">Let the app choose</option>
            {data.map((v) => <optgroup key={v.provider} label={v.label}>{v.speakers.map((s) => <option key={s.id} value={s.id}>{s.id.split(":")[1]![0]!.toUpperCase() + s.id.split(":")[1]!.slice(1)}{s.about && `, ${s.about}`}</option>)}</optgroup>)}
          </select>
        )}</Field>
      )}
    </div>
  );
}

export function MusicJob() {
  const { connections } = useApp();
  const { data, set } = useLoad(() => api.get<TuneView>("/tunes"), [connections]);
  const [busy, run] = useAction();
  if (!data) return null;
  const s = data.setup;
  const choose = (connectionId: number, model: string) => void run(async () => set(await api.put<TuneView>("/tunes/setup", { connectionId, model })));
  return (
    <div className="card form-grid">
      <h3 className="wide">Music</h3>
      {!s ? <p className="wide">To make music for your videos, add Google Gemini above, with an API key.</p> : (
        <>
          <Field label="Made with">{(p) => <select {...p} value={s.connectionId} disabled={busy} onChange={(e) => choose(+e.target.value, s.model.id)}>{data.makers.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}</select>}</Field>
          <Field label="Music model" help="You make music on the page of a video, under Music.">{(p) => <select {...p} value={s.model.id} disabled={busy} onChange={(e) => choose(s.connectionId, e.target.value)}>{data.models.map((m) => <option key={m.id} value={m.id}>{m.id}{m.note && ` (${m.note})`}, about {cents(m.price)} each</option>)}</select>}</Field>
        </>
      )}
    </div>
  );
}
