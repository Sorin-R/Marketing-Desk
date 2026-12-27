import type { ConnectorField } from "../shared/types.ts";
import { Field } from "./ui.tsx";

export type Values = Record<string, string | boolean>;
export const firstValues = (fields: ConnectorField[]): Values => Object.fromEntries(fields.map((f) => [f.key, f.type === "checkbox" ? f.value === "true" : (f.value ?? "")]));

/** Draws the fields that a network or a tool asks for. */
export function Fields({ fields, values, set }: { fields: ConnectorField[]; values: Values; set: (next: Values) => void }) {
  return fields.filter((f) => !f.when || values[f.when[0]] === f.when[1]).map((f) => {
    const change = (v: string | boolean) => set({ ...values, [f.key]: v });
    if (f.type === "checkbox") return (
      <div key={f.key}>
        <label className="choice"><input type="checkbox" required={f.required} checked={values[f.key] === true} onChange={(e) => change(e.target.checked)} /> {f.label}</label>
        {f.help && <p className="help">{f.help}</p>}
      </div>
    );
    const value = String(values[f.key] ?? "");
    return (
      <Field key={f.key} label={f.required ? f.label : `${f.label} (optional)`} help={f.help}>
        {(p) => f.type === "textarea" ? <textarea {...p} rows={5} required={f.required} placeholder={f.placeholder} value={value} onChange={(e) => change(e.target.value)} />
          : f.type === "select" ? (
            <select {...p} required={f.required} value={value} onChange={(e) => change(e.target.value)}>
              {!f.value && <option value="" disabled={f.required}>Choose</option>}
              {f.options?.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          ) : <input {...p} type={f.type === "secret" ? "password" : f.type === "number" ? "number" : "text"} inputMode={f.type === "url" ? "url" : undefined} autoComplete={f.type === "secret" ? "new-password" : "off"} spellCheck={false} required={f.required} placeholder={f.placeholder} value={value} onChange={(e) => change(e.target.value)} />}
      </Field>
    );
  });
}
