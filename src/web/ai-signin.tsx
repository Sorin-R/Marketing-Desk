import { useEffect, useRef, useState } from "react";
import { APP_NAME } from "../shared/app.ts";
import type { AiAccount, AiSignInView } from "../shared/types.ts";
import { api, ApiError, errorText } from "./api.ts";
import { Button, Dialog, Field, Notice, useAction, useLoad } from "./ui.tsx";

export type SignInPlace = "chatgpt" | "openrouter";
const USAGE = "https://chatgpt.com/settings/usage";
export const ManageUsage = () => <a href={USAGE} target="_blank" rel="noreferrer">Manage usage</a>;
/** Shown wherever a model is at work for which the plan pays. */
export const UsingPlan = () => <span className="using-plan">Using ChatGPT plan · <ManageUsage /></span>;

/** Browsers open a new tab only at the click itself, so it is there before the address is known. */
export const newTab = (): Window | null => window.open("", "_blank");
/** The browser runs on another device than the app. Then no page can send it back to the app. */
const elsewhere = () => !["localhost", "127.0.0.1", "[::1]"].includes(location.hostname);

interface Under { ticket: string; address: string; paste: AiSignInView["paste"]; /** The browser did not let the app open a tab. */ blocked: boolean }

/** One sign-in on the page of a provider: opens it, waits, and says how it ended. */
function useSignIn(where: SignInPlace, done: (ticket: string, view: AiSignInView) => void) {
  const [open, setOpen] = useState<Under | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** The account that signed in without allowing the use of its plan. The next try is about the same one. */
  const [refused, setRefused] = useState<number | undefined>();
  const end = (why: string | null = null) => { setOpen(null); setError(why); };
  const show = (ticket: string, v: AiSignInView) => {
    if (v.stage === "failed") { setRefused(v.account?.id); end(v.error ?? "It did not work."); }
    if (v.stage === "done") { setRefused(undefined); end(); done(ticket, v); }
  };
  useEffect(() => {
    if (!open) return;
    let over = false;
    const timer = setInterval(() => {
      api.get<AiSignInView>(`/llm/signin/${open.ticket}`).then((v) => { if (!over) show(open.ticket, v); }, (e: unknown) => {
        // A lost connection may come back. A forgotten sign-in does not.
        if (!over && e instanceof ApiError && e.status === 409) end(errorText(e));
      });
    }, 1500);
    return () => { over = true; clearInterval(timer); };
  });
  const start = async (tab: Window | null, account?: number) => {
    setBusy(true);
    setError(null);
    try {
      const o = await api.post<Omit<Under, "blocked">>("/llm/signin", { where, elsewhere: elsewhere(), account: account ?? refused });
      if (tab) { tab.opener = null; tab.location.href = o.address; }
      setOpen({ ...o, blocked: !tab });
    } catch (e) {
      tab?.close();
      setError(errorText(e));
    }
    setBusy(false);
  };
  const paste = async (text: string) => {
    setBusy(true);
    setError(null);
    try {
      show(open!.ticket, await api.post<AiSignInView>(`/llm/signin/${open!.ticket}/paste`, { text }));
    } catch (e) {
      setError(errorText(e));
    }
    setBusy(false);
  };
  return { open, error, busy, start, paste, cancel: () => end() };
}

const NAME: Record<SignInPlace, string> = { chatgpt: "ChatGPT", openrouter: "OpenRouter" };

function Waiting({ where, s }: { where: SignInPlace; s: ReturnType<typeof useSignIn> }) {
  const [text, setText] = useState("");
  const name = NAME[where], { address, paste, blocked } = s.open!;
  const send = () => { if (text.trim()) void s.paste(text); };
  // It stands inside the form for the model, so it cannot be a form of its own.
  const box = (
    <div className="stack">
      <p>{paste === "code" ? `At the end, ${name} shows a code. Copy it and paste it here.` : "At the end, your browser may say that it cannot open the page. That is fine: copy the whole address of that page and paste it here."}</p>
      <Field label={paste === "code" ? `Code from ${name}` : "Address of the last page"}>{(p) => <input {...p} autoComplete="off" spellCheck={false} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); send(); } }} />}</Field>
      <div className="actions start"><Button busy={s.busy} disabled={!text.trim()} onClick={send}>Go on</Button></div>
    </div>
  );
  return (
    <div className="stack">
      <p role="status"><span className="spinner" aria-hidden /> <strong>Waiting for you to sign in at {name}.</strong> {blocked ? "Press the button to open the page." : "A new tab has opened for that."} {!paste && "This window goes on by itself when you are done."}</p>
      <div className="actions start"><a className="button normal" href={address} target="_blank" rel="noreferrer">{blocked ? "Open the page" : "Open the page again"} <span aria-hidden>↗</span></a><Button kind="quiet" onClick={s.cancel}>Cancel</Button></div>
      {paste ? box : <details><summary>The last page did not open</summary>{box}</details>}
    </div>
  );
}

/** The ChatGPT account that pays for a model. begin: the tab that a button elsewhere has opened already. */
export function PlanAccount({ value, onChange, begin }: { value: number | null; onChange: (account: AiAccount | null) => void; begin?: Window | null }) {
  const { data, error, reload } = useLoad(() => api.get<AiAccount[]>("/llm/accounts"), []);
  const [welcome, setWelcome] = useState(false);
  const [other, setOther] = useState(false);
  const [leaving, leave] = useAction();
  const s = useSignIn("chatgpt", (_, v) => {
    setOther(false);
    if (v.first) setWelcome(true);
    void reload();
    onChange(v.account ?? null);
  });
  const begun = useRef(false);
  useEffect(() => {
    if (!begin || begun.current) return;
    begun.current = true;
    void s.start(begin);
  }, []);
  const mine = data?.find((a) => a.id === value) ?? null;
  // Who has signed in before need not do it again for a second model.
  useEffect(() => {
    if (!data || value !== null || begin) return;
    const ready = data.find((a) => a.signedIn);
    if (ready) onChange(ready);
  }, [data]);
  if (!data) return error ? <Notice kind="bad">{error}</Notice> : null;
  const others = data.filter((a) => a.id !== mine?.id);
  const go = (account?: number) => void s.start(newTab(), account);
  return (
    <div className="plan-account">
      {s.error && <Notice kind="bad" title="It did not work">{s.error}</Notice>}
      {s.open ? <Waiting where="chatgpt" s={s} /> : mine && !other ? (
        <>
          <p>{mine.signedIn ? <>Signed in as <strong>{mine.who}</strong>. <UsingPlan /></> : <>The sign-in of <strong>{mine.who}</strong> has ended.</>}</p>
          <div className="actions start">
            <Button kind={mine.signedIn ? "quiet" : "primary"} busy={s.busy} onClick={() => go(mine.id)}>Sign in again</Button>
            <Button kind="quiet" onClick={() => setOther(true)}>Another ChatGPT account</Button>
          </div>
        </>
      ) : (
        <>
          <p>Answers count towards your own ChatGPT plan, not towards an API bill. In the settings of ChatGPT you can set a weekly limit for this app.</p>
          {others.map((a) => (
            <div key={a.id} className="row">
              <Button busy={s.busy} onClick={() => { if (!a.signedIn) return go(a.id); setOther(false); onChange(a); }}>{a.signedIn ? "Use" : "Sign in as"} {a.who}</Button>
              {a.signedIn && <Button kind="quiet" busy={leaving} onClick={() => void leave(async () => { await api.delete(`/llm/accounts/${a.id}`); await reload(); })}>Sign out</Button>}
            </div>
          ))}
          <div className="actions start"><button type="button" className="button chatgpt" data-oai-siwc-button="" disabled={s.busy} onClick={() => go()}>Continue with ChatGPT</button>{other && <Button kind="quiet" onClick={() => setOther(false)}>Back</Button>}</div>
        </>
      )}
      {welcome && (
        <Dialog title="You're using your ChatGPT plan" onClose={() => setWelcome(false)}>
          <p>What {APP_NAME} asks this AI now counts towards your ChatGPT plan. That also goes for jobs it does while you are away, such as the weekly plan.</p>
          <p>In the settings of ChatGPT you see how much it used, and you can set a limit for this app. <ManageUsage /></p>
          <div className="actions"><Button kind="primary" onClick={() => setWelcome(false)}>Got it</Button></div>
        </Dialog>
      )}
    </div>
  );
}

/** The sign-in gives an API key. It stays on the server; the browser only knows how it ends. */
export function KeySignIn({ where, value, onChange, begin }: { where: SignInPlace; value: { ticket: string; hint: string } | null; onChange: (key: { ticket: string; hint: string } | null) => void; begin?: Window | null }) {
  const s = useSignIn(where, (ticket, v) => onChange({ ticket, hint: v.hint ?? "" }));
  const begun = useRef(false);
  useEffect(() => {
    if (!begin || begun.current) return;
    begun.current = true;
    void s.start(begin);
  }, []);
  return (
    <div className="plan-account">
      {s.error && <Notice kind="bad" title="It did not work">{s.error}</Notice>}
      {s.open ? <Waiting where={where} s={s} /> : value ? (
        <p>You are signed in. {NAME[where]} made a key for this app that ends in <strong>{value.hint}</strong>. <button type="button" className="link" onClick={() => onChange(null)}>Enter a key by hand instead</button></p>
      ) : (
        <>
          <div className="actions start"><Button busy={s.busy} onClick={() => void s.start(newTab())}>Sign in with {NAME[where]}</Button></div>
          <p className="help">On its page you can also set how much this app may spend. You pay {NAME[where]} with prepaid credit. Or enter a key by hand:</p>
        </>
      )}
    </div>
  );
}
