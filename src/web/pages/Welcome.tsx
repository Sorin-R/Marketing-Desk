import { type FormEvent, type ReactNode, useState } from "react";
import { api } from "../api.ts";
import type { AppState } from "../app.tsx";
import { go } from "../router.tsx";
import { Button, Field, Notice, useAction } from "../ui.tsx";

export function Gate({ state, title, children, wide }: { state: AppState; title: string; children: ReactNode; wide?: boolean }) {
  return (
    <main className={wide ? "gate wide" : "gate"}>
      <div className="card">
        <p className="brand"><img src="/icon.svg" alt="" width={32} height={32} /> {state.app}</p>
        <h1>{title}</h1>
        {state.mode === "server" && !state.secure && <Notice kind="warn" title="This connection is not encrypted">Your password could be read on the way. Set up https as the README shows, then come back.</Notice>}
        {children}
      </div>
    </main>
  );
}

export function Welcome({ state, done }: { state: AppState; done: () => Promise<void> }) {
  const [form, setForm] = useState({ name: "", password: "", again: "", code: "" });
  const [busy, run] = useAction();
  const set = (key: keyof typeof form) => (e: { target: { value: string } }) => setForm({ ...form, [key]: e.target.value });
  const differs = form.again.length > 0 && form.again !== form.password;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
      await api.post("/auth/setup", { name: form.name, password: form.password, timezone, ...(state.needsCode && { code: form.code }) });
      go("/", { replace: true });
      await done();
    });
  };
  return (
    <Gate state={state} title="Create your login">
      <p className="muted">This is the only account. It stays {state.mode === "computer" ? "on this computer" : "on your server"}.</p>
      <form onSubmit={submit}>
        {state.needsCode && <Field label="Setup code" help="Printed in the server's log at the first start. It proves that the server is yours.">{(p) => <input {...p} required value={form.code} onChange={set("code")} autoComplete="off" />}</Field>}
        <Field label="Your name">{(p) => <input {...p} required maxLength={60} value={form.name} onChange={set("name")} autoComplete="username" />}</Field>
        <Field label="Password" help="At least 10 characters. It cannot be recovered, so keep it in a safe place.">{(p) => <input {...p} type="password" required minLength={10} value={form.password} onChange={set("password")} autoComplete="new-password" />}</Field>
        <Field label="Password again" error={differs ? "The two passwords are different." : undefined}>{(p) => <input {...p} type="password" required value={form.again} onChange={set("again")} autoComplete="new-password" />}</Field>
        <Button kind="primary" type="submit" busy={busy} disabled={differs}>Create login</Button>
      </form>
    </Gate>
  );
}

export function SignIn({ state, done }: { state: AppState; done: () => Promise<void> }) {
  const [form, setForm] = useState({ name: "", password: "" });
  const [busy, run] = useAction();
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      await api.post("/auth/login", form);
      await done();
    });
  };
  return (
    <Gate state={state} title="Sign in">
      <form onSubmit={submit}>
        <Field label="Your name">{(p) => <input {...p} required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} autoComplete="username" />}</Field>
        <Field label="Password">{(p) => <input {...p} type="password" required value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} autoComplete="current-password" />}</Field>
        <Button kind="primary" type="submit" busy={busy}>Sign in</Button>
      </form>
    </Gate>
  );
}
