import { useState } from "react";
import { type Brain, EMPTY_BRAIN } from "../../shared/types.ts";
import { api } from "../api.ts";
import { useApp } from "../app.tsx";
import { DeleteBusiness } from "../businesses.tsx";
import { Link, useUnsaved } from "../router.tsx";
import { Title } from "../title.tsx";
import { Button, Field, Loading, Notice, useAction, useLoad, useToast } from "../ui.tsx";

export function Business() {
  const { data, error, set } = useLoad(() => api.get<Brain>("/brain"), []);
  if (!data) return <Loading error={error} />;
  return <Profile saved={data} onSaved={set} />;
}

const lines = (list: string[]) => list.join("\n");
const split = (text: string) => text.split("\n").map((l) => l.trim()).filter(Boolean);
const commas = (text: string) => text.split(",").map((l) => l.trim()).filter(Boolean);

function Profile({ saved, onSaved }: { saved: Brain; onSaved: (b: Brain) => void }) {
  const { connections, business, reload } = useApp();
  const [b, setB] = useState(saved);
  // Lists are edited as plain text and split on saving, so that typing a comma or a new line works.
  const [text, setText] = useState(() => listText(saved));
  const [url, setUrl] = useState(saved.website);
  const [pages, setPages] = useState<string[] | null>(null);
  const [saving, runSave] = useAction();
  const [reading, runRead] = useAction();
  const toast = useToast();
  const whole = (): Brain => ({ ...b, facts: split(text.facts), languages: commas(text.languages), countries: commas(text.countries), colors: commas(text.colors).filter((c) => /^#[\da-f]{6}$/i.test(c)), products: b.products.filter((p) => p.name.trim()) });
  const dirty = JSON.stringify(whole()) !== JSON.stringify({ ...EMPTY_BRAIN, ...saved });
  useUnsaved(dirty);
  const field = (key: "name" | "website" | "summary" | "audience" | "tone" | "avoid" | "contact" | "logo") => ({ value: b[key], onChange: (e: { target: { value: string } }) => setB((o) => ({ ...o, [key]: e.target.value })) });
  const list = (key: keyof typeof text) => ({ value: text[key], onChange: (e: { target: { value: string } }) => setText((o) => ({ ...o, [key]: e.target.value })) });
  const product = (i: number, change: Partial<Brain["products"][number]>) => setB((o) => ({ ...o, products: o.products.map((p, n) => (n === i ? { ...p, ...change } : p)) }));

  const read = () =>
    runRead(async () => {
      const r = await api.post<{ brain: Brain; pages: string[] }>("/brain/learn", { url });
      setB(r.brain);
      setText(listText(r.brain));
      setPages(r.pages);
    });
  const save = () =>
    runSave(async () => {
      const next = await api.put<Brain>("/brain", whole());
      onSaved(next);
      setB(next);
      setText(listText(next));
      setPages(null);
      if (next.name !== saved.name) await reload();
      toast("Saved. The AI uses it from now on.");
    });

  return (
    <>
      <Title help="profile">Your business</Title>
      <p>The AI reads this before it writes. The better it is, the less you have to correct.</p>
      <section className="card ai" aria-labelledby="read">
        <h2 id="read">Fill it in from your website</h2>
        {!connections.length ? <p>This needs an AI model. <Link to="/settings">Add one in Settings</Link>, or fill in the form by hand.</p> : (
          <form className="row" onSubmit={(e) => { e.preventDefault(); void read(); }}>
            <Field label="Website address">{(p) => <input {...p} inputMode="url" required value={url} onChange={(e) => setUrl(e.target.value)} placeholder="yourshop.com" />}</Field>
            <Button kind="primary" type="submit" busy={reading}>{reading ? "Reading your website" : "Read my website"}</Button>
          </form>
        )}
        {pages && <Notice kind="warn" title="Please check everything below, then save">The AI read {pages.length} {pages.length === 1 ? "page" : "pages"} and can misunderstand things. Nothing is stored until you press Save.</Notice>}
      </section>
      <form className="card form-grid" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <Field label="Business name">{(p) => <input {...p} maxLength={200} {...field("name")} />}</Field>
        <Field label="Website">{(p) => <input {...p} maxLength={500} {...field("website")} />}</Field>
        <Field wide label="What you do">{(p) => <textarea {...p} rows={3} maxLength={3000} {...field("summary")} />}</Field>
        <Field wide label="Your customers">{(p) => <textarea {...p} rows={2} maxLength={2000} {...field("audience")} placeholder="Families in Cluj who want quick, healthy lunches" />}</Field>
        <Field wide label="How you sound">{(p) => <textarea {...p} rows={2} maxLength={1000} {...field("tone")} placeholder="Friendly and direct, a little humour, never pushy" />}</Field>
        <Field wide label="Never say or do">{(p) => <textarea {...p} rows={2} maxLength={2000} {...field("avoid")} placeholder="No health claims. Do not mention competitors." />}</Field>
        <fieldset className="wide products">
          <legend>Products and services</legend>
          {b.products.map((p, i) => (
            <div key={i} className="product">
              <input aria-label={`Product ${i + 1}: name`} placeholder="Name" maxLength={200} value={p.name} onChange={(e) => product(i, { name: e.target.value })} />
              <input aria-label={`Product ${i + 1}: price`} placeholder="Price" maxLength={100} value={p.price} onChange={(e) => product(i, { price: e.target.value })} />
              <input aria-label={`Product ${i + 1}: link`} placeholder="Link" maxLength={500} value={p.url} onChange={(e) => product(i, { url: e.target.value })} />
              <textarea aria-label={`Product ${i + 1}: description`} placeholder="Description" rows={2} maxLength={1000} value={p.description} onChange={(e) => product(i, { description: e.target.value })} />
              <Button kind="quiet" aria-label={`Remove product ${i + 1}`} onClick={() => setB((o) => ({ ...o, products: o.products.filter((_, n) => n !== i) }))}>Remove</Button>
            </div>
          ))}
          <Button disabled={b.products.length >= 60} onClick={() => setB((o) => ({ ...o, products: [...o.products, { name: "", description: "", price: "", url: "" }] }))}>Add a product</Button>
        </fieldset>
        <Field wide label="Facts the AI may use" help="One per line: opening hours, delivery areas, guarantees, awards. It is told not to invent others.">{(p) => <textarea {...p} rows={4} {...list("facts")} />}</Field>
        <Field label="Languages" help="Separated by commas">{(p) => <input {...p} {...list("languages")} placeholder="Romanian, English" />}</Field>
        <Field label="Countries" help="Separated by commas">{(p) => <input {...p} {...list("countries")} placeholder="Romania, Germany" />}</Field>
        <Field label="Contact" help="As it may appear in posts">{(p) => <input {...p} maxLength={1000} {...field("contact")} />}</Field>
        <Field label="Brand colours" help={<span className="swatches">{commas(text.colors).filter((c) => /^#[\da-f]{6}$/i.test(c)).map((c) => <i key={c} style={{ background: c }} title={c} />)} Like #0d6b54, separated by commas</span>}>{(p) => <input {...p} {...list("colors")} />}</Field>
        <div className="actions wide start"><Button kind="primary" type="submit" busy={saving} disabled={!dirty}>Save</Button>{!dirty && <span className="muted">Everything is saved.</span>}</div>
      </form>
      <DeleteBusiness name={business} />
    </>
  );
}

const listText = (b: Brain) => ({ facts: lines(b.facts), languages: b.languages.join(", "), countries: b.countries.join(", "), colors: b.colors.join(", ") });
