import { type FormEvent, useMemo, useState } from "react";
import { type Column, COLUMNS, dayOrder, guessColumns, type ImportOptions, type ImportResult, isHeader, MAX_PEOPLE, parseTable, readPeople } from "../shared/contacts.ts";
import { utcToLocal } from "../shared/time.ts";
import { api, errorText } from "./api.ts";
import { useApp } from "./app.tsx";
import { countPeople } from "./pages/Contacts.tsx";
import { Button, Dialog, Field, Notice, useAction } from "./ui.tsx";

const LARGEST = 1_800_000;

/** Old versions of Excel do not say which signs they used. */
async function readText(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) throw new Error("This is an Excel file. Open it, choose Save as, and take the file type CSV. Then choose the new file here.");
  if (bytes.length > LARGEST) throw new Error("This file is too large. Please split it into smaller ones.");
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

interface Chosen { name: string; text: string; table: string[][] }

/** Shows what the app understood before anything is saved. */
export function ImportDialog({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const { settings } = useApp();
  const today = utcToLocal(Date.now(), settings.timezone).slice(0, 10);
  const [file, setFile] = useState<Chosen | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [o, setO] = useState<ImportOptions | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [busy, run] = useAction();

  const choose = async (f: File | undefined) => {
    if (!f) return;
    setError(null);
    try {
      const text = await readText(f);
      const table = parseTable(text);
      if (!table.length) throw new Error("This file is empty.");
      if (table.length > MAX_PEOPLE + 1) throw new Error(`One file can have up to ${MAX_PEOPLE.toLocaleString()} people. Please split it.`);
      const header = isHeader(table);
      const columns = guessColumns(table, header);
      const order = dayOrder(cells(table, columns, header));
      setFile({ name: f.name, text, table });
      setO({ columns, header, order: order === "either" ? "dmy" : order, agreed: "none", how: "", isNew: false, group: "" });
    } catch (e) {
      setFile(null);
      setError(errorText(e));
    }
  };
  const found = useMemo(() => (file && o ? readPeople(file.table, o, today) : null), [file, o, today]);
  const change = (next: Partial<ImportOptions>) => setO((old) => old && { ...old, ...next });
  const setColumn = (i: number, c: Column) => {
    // One column, one meaning: the old one is left out.
    const columns = o!.columns.map((x, n) => (n === i ? c : c !== "skip" && x === c ? "skip" : x));
    change({ columns, ...(o!.agreed === "column" && !columns.includes("agreed") && { agreed: "none" as const }) });
  };

  if (result) {
    return (
      <Dialog title="Add from a file" onClose={() => { onDone(); onClose(); }}>
        <Notice kind="good" title={result.added || !result.updated ? `${countPeople(result.added)} added` : "Everybody was there already"}>{result.updated > 0 && `${countPeople(result.updated)} ${result.updated === 1 ? "was" : "were"} in your contacts before. The app filled in what was missing there.`}</Notice>
        <Problems list={result.problems} />
        <div className="actions"><Button kind="primary" onClick={() => { onDone(); onClose(); }}>Done</Button></div>
      </Dialog>
    );
  }
  const send = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => setResult(await api.post<ImportResult>("/contacts/import", { text: file!.text, ...o! })));
  };
  const either = !!file && !!o && dayOrder(cells(file.table, o.columns, o.header)) === "either";
  const withAddress = found?.people.filter((p) => p.email).length ?? 0;
  const agreed = found?.people.filter((p) => p.agreed).length ?? 0;
  const noHow = !!o && o.agreed !== "none" && !o.how.trim() && !!found?.people.some((p) => p.agreed && !p.how);
  return (
    <Dialog title="Add from a file" onClose={onClose} wide>
      <div className="stack">
        <p>Take a list from Excel, Google Sheets, your till or your online shop. Save it there as a <strong>CSV</strong> file, then choose it here.</p>
        <Field label="File">{(p) => <input {...p} type="file" accept=".csv,.txt,.tsv,text/csv,text/plain" onChange={(e) => void choose(e.target.files?.[0])} />}</Field>
        {error && <Notice kind="bad" title="This file cannot be used">{error}</Notice>}
      </div>
      {file && o && found && (
        <form onSubmit={send}>
          <section aria-labelledby="columns">
            <h3 id="columns">What is in the columns?</h3>
            <ul className="plain-list columns">
              {o.columns.map((c, i) => {
                const title = (o.header && file.table[0]![i]) || `Column ${i + 1}`;
                const samples = file.table.slice(o.header ? 1 : 0, 40).map((r) => r[i]).filter(Boolean).slice(0, 2).join(", ");
                return (
                  <li key={i}>
                    <label htmlFor={`column-${i}`}><strong>{title}</strong> <span className="muted">{samples || "empty"}</span></label>
                    <select id={`column-${i}`} value={c} onChange={(e) => setColumn(i, e.target.value as Column)}>{Object.entries(COLUMNS).map(([k, name]) => <option key={k} value={k}>{name}</option>)}</select>
                  </li>
                );
              })}
            </ul>
            <label className="choice"><input type="checkbox" checked={o.header} onChange={(e) => change({ header: e.target.checked })} /> <span>The first line has the names of the columns</span></label>
            {either && <Field label="What does 03/10/2026 mean in this file?">{(p) => <select {...p} value={o.order} onChange={(e) => change({ order: e.target.value as "dmy" | "mdy" })}><option value="dmy">3 October</option><option value="mdy">10 March</option></select>}</Field>}
          </section>
          {withAddress > 0 && (
            <fieldset>
              <legend>Did these people agree to get emails from you?</legend>
              <label className="choice"><input type="radio" name="agreed" checked={o.agreed === "none"} onChange={() => change({ agreed: "none", isNew: false })} /> <span>No, or I am not sure<span className="help">They are saved, and the app does not write to them.</span></span></label>
              {o.columns.includes("agreed") && <label className="choice"><input type="radio" name="agreed" checked={o.agreed === "column"} onChange={() => change({ agreed: "column" })} /> <span>Some of them. The file says who did</span></label>}
              <label className="choice"><input type="radio" name="agreed" checked={o.agreed === "all"} onChange={() => change({ agreed: "all" })} /> <span>Yes, all of them<span className="help">Say this only if it is true. In many countries it is forbidden to write to people who did not agree.</span></span></label>
              {o.agreed !== "none" && (
                <div className="stack">
                  <Field label="How did they agree?" help={o.columns.includes("how") ? "For everybody where the file does not say it." : "You may have to prove it one day."}>{(p) => <input {...p} maxLength={300} required={noHow} placeholder="Newsletter form on our website" value={o.how} onChange={(e) => change({ how: e.target.value })} />}</Field>
                  <label className="choice"><input type="checkbox" checked={o.isNew} onChange={(e) => change({ isNew: e.target.checked })} /> <span>They joined just now, so the welcome email is meant for them<span className="help">Leave this off for a list of old customers.</span></span></label>
                </div>
              )}
            </fieldset>
          )}
          <Field label="Put all of them into a group" help="You can leave this empty.">{(p) => <input {...p} autoComplete="off" maxLength={60} value={o.group} onChange={(e) => change({ group: e.target.value })} />}</Field>
          <div className="notice info" role="status"><strong>{countPeople(found.people.length)} found</strong><div>{withAddress === found.people.length ? "All of them have an email address." : `${withAddress.toLocaleString()} of them have an email address.`} {o.agreed !== "none" && `${countPeople(agreed)} agreed to get emails.`}</div></div>
          <Problems list={found.problems} />
          <div className="actions"><Button onClick={onClose}>Cancel</Button><Button kind="primary" type="submit" busy={busy} disabled={!found.people.length}>Add {countPeople(found.people.length)}</Button></div>
        </form>
      )}
    </Dialog>
  );
}

const cells = (table: string[][], columns: Column[], header: boolean) => {
  const i = columns.indexOf("lastOrder");
  return i < 0 ? [] : table.slice(header ? 1 : 0).map((r) => r[i] ?? "").filter(Boolean);
};

function Problems({ list }: { list: string[] }) {
  if (!list.length) return null;
  return <details><summary>{list.length === 1 ? "One line needs a look" : `${list.length.toLocaleString()} lines need a look`}</summary><ul className="muted">{list.slice(0, 50).map((p) => <li key={p}>{p}</li>)}{list.length > 50 && <li>And {(list.length - 50).toLocaleString()} more.</li>}</ul></details>;
}
