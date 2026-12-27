import { type ReactNode, useState } from "react";
import { errorText } from "./api.ts";
import { here } from "./here.ts";
import { copyText, useToast } from "./ui.tsx";

/** The pieces that the long key guides are made of. */
export const Go = ({ to, children }: { to: string; children: ReactNode }) => <a className="button normal" href={to} target="_blank" rel="noreferrer">{children} <span aria-hidden>↗</span></a>;
export const B = ({ children }: { children: ReactNode }) => <strong>{children}</strong>;

export function Copy({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  const toast = useToast();
  return <button type="button" className="copy" aria-label={`Copy ${text}`} onClick={() => void copyText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 1500); }, (e: unknown) => toast(errorText(e), true))}><code>{text}</code> <span aria-live="polite">{done ? "Copied" : "Copy"}</span></button>;
}

/** locked: the number of a step that cannot be opened yet. */
export const Steps = ({ titles, step, locked, to }: { titles: string[]; step: number; locked?: number; to: (n: number) => void }) => (
  <ol className="guide-steps" aria-label="Steps">
    {titles.map((t, i) => <li key={t}><button type="button" aria-current={step === i + 1 ? "step" : undefined} disabled={i + 1 === locked} onClick={() => to(i + 1)}><span aria-hidden>{i + 1}</span>{t}</button></li>)}
  </ol>
);

/** People leave a guide to work on the network's pages, and may come back tomorrow. Only the step is remembered, never a key. */
export function useStep(guide: string, last: number, start: number | null): [number, (n: number) => void] {
  const place = `${guide}-${here()}`;
  const [step, set] = useState(() => start ?? Math.min(last, Math.max(1, Number(localStorage.getItem(place)) || 1)));
  return [step, (n) => {
    set(n);
    if (n <= last) localStorage.setItem(place, String(n));
  }];
}
