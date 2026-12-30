/** The first words of a post: other ones to choose from, and a check of how easy the text is to read. */
import { useEffect, useId, useRef, useState } from "react";
import { type Opening, LEVELS, reading, splitOpening, WAYS } from "../shared/reading.ts";
import { api, errorText } from "./api.ts";
import { cents } from "./pictures.tsx";
import { Button, Dialog, Notice } from "./ui.tsx";

/** Stands under the text while the owner writes. */
export function ReadingCheck({ text }: { text: string }) {
  const { level, tips } = reading(text);
  if (!level && !tips.length) return null;
  const word = level ? LEVELS[level] : "";
  if (!tips.length) return <p className={`reading ${level}`}>{word}</p>;
  return (
    <details className={`reading ${level ?? "fine"}`}>
      <summary>{word || "How it reads"}<span className="muted">, {tips.length} {tips.length === 1 ? "tip" : "tips"}</span></summary>
      <ul>{tips.map((t) => <li key={t.say}><q>{t.about}</q> {t.say}</li>)}</ul>
    </details>
  );
}

export function OpeningsDialog({ text, network, onUse, onClose }: { text: string; network: string | null; onUse: (opening: string) => void; onClose: () => void }) {
  const now = splitOpening(text).opening;
  const name = useId();
  const [list, setList] = useState<Opening[]>([]);
  const [chosen, setChosen] = useState(now);
  const [cost, setCost] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const stop = useRef<AbortController | null>(null);
  const ask = async () => {
    const mine = new AbortController();
    stop.current?.abort();
    stop.current = mine;
    setBusy(true);
    setError(null);
    try {
      const r = await api.post<{ openings: Opening[]; cost: number | null }>("/write/openings", { text, network }, mine.signal);
      if (mine.signal.aborted) return;
      setList(r.openings);
      setCost(r.cost);
      setChosen((c) => (r.openings.some((o) => o.text === c) ? c : now));
    } catch (e) {
      if (!mine.signal.aborted) setError(errorText(e));
    }
    if (!mine.signal.aborted) setBusy(false);
  };
  useEffect(() => { void ask(); return () => stop.current?.abort(); }, []);
  const line = (value: string, label: string) => (
    <label key={value} className="opening"><input type="radio" name={name} checked={chosen === value} onChange={() => setChosen(value)} /><span><strong>{value}</strong><span className="muted">{label}, {value.length} characters</span></span></label>
  );
  return (
    <Dialog title="Other opening lines" onClose={onClose}>
      <p>The first words decide whether people read on. Choose one. The rest of the text stays as it is.</p>
      <fieldset className="openings"><legend className="sr">Opening lines</legend>
        {line(now, "Now")}
        {list.map((o) => line(o.text, WAYS[o.way]))}
      </fieldset>
      {busy && <p className="muted" role="status"><span className="spinner" aria-hidden /> Your AI writes other beginnings…</p>}
      {error && <Notice kind="bad">{error}</Notice>}
      {cost !== null && !busy && <p className="help">That cost about {cents(cost)}.</p>}
      <div className="actions">
        <Button kind="quiet" disabled={busy} onClick={() => void ask()}>{error ? "Try again" : "Write other ones"}</Button>
        <Button kind="primary" disabled={chosen === now} onClick={() => onUse(chosen)}>Use this one</Button>
      </div>
    </Dialog>
  );
}
