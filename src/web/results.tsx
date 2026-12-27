import { type FormEvent, useState } from "react";
import { COMMON, hasNumbers, METRICS, type Numbers, type PostNumbers } from "../shared/results.ts";
import { api } from "./api.ts";
import { Button, Dialog, Field, useAction } from "./ui.tsx";

const count = (n: number) => n.toLocaleString();
const WORDS: Record<(typeof COMMON)[number], [string, string]> = { views: ["view", "views"], likes: ["like", "likes"], comments: ["comment", "comments"], shares: ["share", "shares"], saves: ["save", "saves"], clicks: ["click", "clicks"] };
const inWords = (n: Numbers) => COMMON.flatMap((m) => (n[m] === undefined ? [] : [`${count(n[m])}\u00a0${WORDS[m][n[m] === 1 ? 0 : 1]}`])).join(" · ");

/** One line with the numbers of one post in one channel, or the reason why there are none. */
export function PostResult({ target, name, network, automatic, result, onChange }: { target: number; name: string; network: string; automatic: boolean; result: PostNumbers | null; onChange: () => void }) {
  const [open, setOpen] = useState(false);
  const known = result !== null && hasNumbers(result.numbers);
  // The owner types numbers in only where the app cannot read any.
  const byHand = !!result?.byHand || (!known && (!automatic || result?.at != null));
  return (
    <div className="post-result">
      <p>
        {known ? <strong>{inWords(result.numbers)}</strong> : <span className="muted">{result?.gone ? "" : automatic ? (result?.note ?? "The app looks for the first numbers about an hour after posting.") : `The app cannot read numbers from ${network}.`}</span>}
        {result?.gone && <span className="muted">{known ? " " : ""}The post is no longer on {network}.</span>}
        {byHand && !result?.gone && <> <button type="button" className="link" aria-label={`${known ? "Change the numbers" : "Enter the numbers"} of ${name} on ${network}`} onClick={() => setOpen(true)}>{known ? "Change" : "Enter the numbers"}</button></>}
      </p>
      {open && <NumbersDialog target={target} name={name} network={network} start={result?.byHand ? result.numbers : {}} onClose={() => setOpen(false)} onSaved={() => { setOpen(false); onChange(); }} />}
    </div>
  );
}

const TYPED = ["views", "likes", "comments", "shares"] as const;
function NumbersDialog({ target, name, network, start, onClose, onSaved }: { target: number; name: string; network: string; start: Numbers; onClose: () => void; onSaved: () => void }) {
  const [values, setValues] = useState(() => Object.fromEntries(TYPED.map((m) => [m, start[m]?.toString() ?? ""])));
  const [busy, run] = useAction();
  const save = (e: FormEvent) => {
    e.preventDefault();
    const numbers = Object.fromEntries(TYPED.flatMap((m) => (values[m] === "" ? [] : [[m, Number(values[m])]])));
    void run(async () => {
      await api.put(`/targets/${target}/numbers`, Object.keys(numbers).length ? numbers : null);
      onSaved();
    });
  };
  return (
    <Dialog title={`Numbers from ${network}`} onClose={onClose}>
      <form onSubmit={save}>
        <p>Open “{name}” on {network} and copy what you see there. Leave a field empty if {network} does not show it.</p>
        <div className="row numbers-form">{TYPED.map((m) => <Field key={m} label={METRICS[m].name}>{(p) => <input {...p} type="number" inputMode="numeric" min={0} max={1e10} step={1} value={values[m]} onChange={(e) => setValues({ ...values, [m]: e.target.value })} />}</Field>)}</div>
        <div className="actions"><Button onClick={onClose}>Cancel</Button><Button kind="primary" type="submit" busy={busy}>Save</Button></div>
      </form>
    </Dialog>
  );
}
