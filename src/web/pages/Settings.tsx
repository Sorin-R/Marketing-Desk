import { type FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { type AiAccount, type CheckId, type CheckResult, type Connection, type Effort, EFFORTS, type ModelInfo, type PictureModel, type PictureSetup, type ProviderInfo, type TestReport } from "../../shared/types.ts";
import { SOURCE_URL } from "../../shared/app.ts";
import { type Quality, QUALITY_NAME } from "../../shared/pictures.ts";
import { AiAppsSettings } from "../ai-apps.tsx";
import { api, errorText } from "../api.ts";
import { ManageUsage, newTab, KeySignIn, PlanAccount, UsingPlan } from "../ai-signin.tsx";
import { type AppSettings, useApp } from "../app.tsx";
import { Appearance } from "../appearance.tsx";
import { showMoment, showMoney } from "../format.ts";
import { EmptyServer, MoveOut } from "../move.tsx";
import { MusicJob, VideoJob, VoiceJob } from "../jobs.tsx";
import { EditorSettings } from "../editor-settings.tsx";
import { PhoneSettings } from "../phone.tsx";
import { cents, type StudioState } from "../pictures.tsx";
import { go, usePath } from "../router.tsx";
import type { LinkState } from "./ToolPage.tsx";
import { Title } from "../title.tsx";
import { Badge, Button, ConfirmButton, Dialog, Field, Loading, Notice, useAction, useLoad, useToast } from "../ui.tsx";
import { UpdateSettings } from "../update.tsx";
import { WifiSettings } from "../wifi.tsx";

const TABS = [["ai", "AI models"], ["apps", "Other AI apps"], ["editor", "Photo and video editor"], ["look", "Appearance"], ["publishing", "Publishing"], ["phone", "Your phone"], ["wifi", "Your Wi-Fi"], ["server", "Your server"], ["email", "No more email"], ["login", "Login"], ["update", "Updates"], ["activity", "Activity"]] as const;

/** The topic of the page Help for each part. */
const HELP: Record<string, string> = { apps: "apps", editor: "editor", look: "look", publishing: "stop", phone: "phone", wifi: "wifi", server: "move", email: "unsubscribe", login: "login", update: "update" };

export function Settings() {
  const { query } = usePath();
  const { state } = useApp();
  // A server can be opened from everywhere already.
  const tabs = TABS.filter(([id]) => id !== "wifi" || state.mode === "computer");
  const tab = tabs.find(([id]) => id === query.get("tab"))?.[0] ?? "ai";
  return (
    <>
      <Title help={HELP[tab] ?? "key"}>Settings</Title>
      <div className="tabs" role="tablist" aria-label="Settings">{tabs.map(([id, label]) => <button type="button" key={id} role="tab" aria-selected={tab === id} onClick={() => go(`/settings?tab=${id}`)}>{id === "server" && state.mode === "server" ? "Your computer" : label}</button>)}</div>
      {tab === "ai" && <Models />}
      {tab === "apps" && <AiAppsSettings />}
      {tab === "editor" && <EditorSettings />}
      {tab === "look" && <section aria-labelledby="look"><h2 id="look">Appearance</h2><div className="card look-card"><Appearance /></div></section>}
      {tab === "publishing" && <Publishing />}
      {tab === "phone" && <PhoneSettings />}
      {tab === "wifi" && <WifiSettings />}
      {tab === "server" && (state.mode === "server" ? <YourComputer /> : <YourServer />)}
      {tab === "email" && <NoMoreEmail />}
      {tab === "login" && <LoginSettings />}
      {tab === "update" && <UpdateSettings />}
      {tab === "activity" && <Activity />}
      <p className="muted version">{state.app} {state.version}, free software under the AGPL-3.0 licence.{SOURCE_URL && <> <a href={SOURCE_URL} target="_blank" rel="noreferrer">Source code</a>, <a href={`${SOURCE_URL}/releases`} target="_blank" rel="noreferrer">newer versions</a>, <a href={`${SOURCE_URL}/issues/new/choose`} target="_blank" rel="noreferrer">report a problem</a></>}</p>
    </>
  );
}

const EFFORT_LABEL: Record<Effort, string> = { auto: "Automatic", low: "Low: fast and cheap", medium: "Medium", high: "High: careful", maximum: "Maximum: slowest, costs most" };
const CHECK_LABEL: Record<CheckId, string> = { key: "Key accepted", model: "Model found", answer: "Writes an answer", effort: "Effort setting", tools: "Uses tools (needed for the chat)", data: "Structured data (needed for the Write button)" };
const CHECK_ORDER = Object.keys(CHECK_LABEL) as CheckId[];
type Provider = ProviderInfo & { noModelList: boolean };

function Models() {
  const { connections, settings, reload, businesses, used } = useApp();
  const { data: providers, error } = useLoad(() => api.get<Provider[]>("/llm/providers"), []);
  const { data: accounts, reload: reloadAccounts } = useLoad(() => api.get<AiAccount[]>("/llm/accounts"), [connections]);
  const [editing, setEditing] = useState<Connection | "new" | { provider: string; tab: Window | null } | null>(null);
  const toast = useToast();
  const [testing, setTesting] = useState<number | null>(null);
  const [busy, run] = useAction();
  if (!providers) return <Loading error={error} />;
  const closed = () => { setEditing(null); void reloadAccounts(); };
  const remove = (c: Connection) => void run(async () => {
    const { ended } = await api.delete<{ ended: boolean }>(`/llm/connections/${c.id}`);
    if (!ended) toast("The model is removed. ChatGPT did not confirm that the sign-in has ended, so disconnect this app in the settings of ChatGPT too.", true);
    await reload();
  });
  const signInWith = (["chatgpt", "openrouter"] as const).filter((id) => !connections.some((c) => c.provider === id));
  const saved = async (c: Connection) => {
    setEditing(null);
    await reload();
    setTesting(c.id);
  };
  const setRole = (role: "default" | "chat" | "writing" | "checking" | "learning", value: string) =>
    run(async () => {
      await api.put("/llm/roles", { ...settings.roles, [role]: value ? +value : null });
      await reload();
    });
  return (
    <section aria-labelledby="models">
      <div className="row between"><h2 id="models">AI models</h2><Button kind="primary" onClick={() => setEditing("new")}>Add a model</Button></div>
      {!connections.length && <p>Add a model from any provider with your own API key, sign in with an account you have, or use a free one on this computer with Ollama or LM Studio.</p>}
      {signInWith.length > 0 && (
        <div className="signin-cards">
          {signInWith.includes("chatgpt") && (
            <article className="card">
              <h3>Use your ChatGPT plan</h3>
              <p className="muted">With ChatGPT Plus or Pro, your subscription pays for the answers. You need no API key.</p>
              {/* Who has signed in before chooses the account first. */}
              <div className="actions start"><button type="button" className="button chatgpt" data-oai-siwc-button="" disabled={!accounts} onClick={() => setEditing({ provider: "chatgpt", tab: accounts?.length ? null : newTab() })}>Continue with ChatGPT</button></div>
            </article>
          )}
          {signInWith.includes("openrouter") && (
            <article className="card">
              <h3>Use an OpenRouter account</h3>
              <p className="muted">One account for hundreds of models, paid with prepaid credit. Some are free.</p>
              <div className="actions start"><Button onClick={() => setEditing({ provider: "openrouter", tab: newTab() })}>Sign in with OpenRouter</Button></div>
            </article>
          )}
        </div>
      )}
      <div className="stack">
        {connections.map((c) => (
          <article key={c.id} className="card">
            <div className="row">
              <h3>{c.label}</h3>
              {settings.roles.default === c.id && <Badge tone="info">Main model</Badge>}
              {c.account && !c.account.signedIn ? <Badge tone="bad">Signed out</Badge> : !c.lastTest ? <Badge tone="warn">Not tested</Badge> : c.lastTest.ok ? <Badge tone="good">Works</Badge> : <Badge tone="bad">Test failed</Badge>}
            </div>
            <p className="muted">{c.model} · Effort: {c.effort === "auto" ? "automatic" : c.effort}{c.keyHint && ` · Key ends in ${c.keyHint}`}{c.account && <> · {c.account.who} · <UsingPlan /></>}</p>
            {c.account && !c.account.signedIn && <Notice kind="bad" title="The ChatGPT sign-in has ended">This model cannot answer until you sign in again. <button type="button" className="link" onClick={() => setEditing(c)}>Sign in again</button></Notice>}
            {c.lastTest && testing !== c.id && c.account?.signedIn !== false && <p>{c.lastTest.summary} <span className="muted">Tested {showMoment(c.lastTest.at)}.</span></p>}
            <p className="muted">This month: {c.tokensThisMonth.toLocaleString()} tokens{(c.priceIn !== null || c.priceOut !== null || c.spentThisMonth > 0) && `, about ${showMoney(c.spentThisMonth)}`}{c.monthlyLimit !== null && ` of ${showMoney(c.monthlyLimit)}`}</p>
            {testing === c.id && <TestRun key={`${c.id}`} id={c.id} plan={!!c.account} onDone={() => void reload()} />}
            <div className="actions start">
              <Button onClick={() => { setTesting(null); setTimeout(() => setTesting(c.id)); }}>Test</Button>
              <Button onClick={() => setEditing(c)}>Edit</Button>
              <ConfirmButton busy={busy} question={`Remove ${c.label}${businesses.length > 1 ? " for all your businesses" : ""}? ${!c.account ? "Its saved key is deleted." : connections.some((x) => x.id !== c.id && x.account?.id === c.account!.id) ? "Your other model with this ChatGPT account goes on working." : "The app also signs out of this ChatGPT account."}`} confirm="Remove" onConfirm={() => remove(c)}>Remove</ConfirmButton>
            </div>
          </article>
        ))}
      </div>
      {connections.length > 0 && businesses.length > 1 && (
        <div className="card">
          <h3>This month by business</h3>
          <p className="muted">Your AI models, their keys and their monthly limits work for all your businesses together.</p>
          <ul className="list">
            {businesses.map((b) => { const u = used.find((x) => x.business === b.id); return <li key={b.id} className="row"><span className="grow">{b.name}</span><span className="muted">{(u?.tokens ?? 0).toLocaleString()} tokens, about {showMoney(u?.cost ?? 0)}</span></li>; })}
            {used.filter((u) => u.business === null).map((u) => <li key="gone" className="row"><span className="grow">Deleted businesses</span><span className="muted">{u.tokens.toLocaleString()} tokens, about {showMoney(u.cost)}</span></li>)}
          </ul>
        </div>
      )}
      <h2 className="jump" id="jobs">Which AI does what</h2>
      <p className="muted">Text, pictures, videos, voice and music can each have their own AI. This counts for all your businesses.</p>
      <div className="card form-grid">
        <h3 className="wide">Text</h3>
        {!connections.length ? <p className="wide">Add a model above. It writes your posts and answers in the chat.</p>
          : connections.length === 1 ? <p className="wide">{connections[0]!.label} ({connections[0]!.model}) does all the writing. With a second model, you can choose here which one does what.</p>
          : ([["default", "Main model"], ["chat", "Chat"], ["writing", "Writing posts"], ["checking", "Checking posts before you approve them"], ["learning", "Reading your website"]] as const).map(([role, label]) => (
            <Field key={role} label={label}>{(p) => (
              <select {...p} value={settings.roles[role] ?? ""} disabled={busy} onChange={(e) => void setRole(role, e.target.value)}>
                {role !== "default" && <option value="">Same as the main model</option>}
                {connections.map((c) => <option key={c.id} value={c.id}>{c.label} ({c.model})</option>)}
              </select>
            )}</Field>
          ))}
      </div>
      <PictureSettings key={connections.map((c) => `${c.id}${c.provider}`).join()} onSpent={() => void reload()} />
      <VideoJob onSpent={() => void reload()} />
      <VoiceJob voice={settings.voice ?? ""} />
      <MusicJob />
      {editing && <ModelDialog providers={providers} connection={editing === "new" || "tab" in editing ? null : editing} begin={editing !== "new" && "tab" in editing ? editing : undefined} onClose={closed} onSaved={(c) => void saved(c)} />}
    </section>
  );
}

/** Which AI makes the pictures. It uses the keys of the models above. */
function PictureSettings({ onSpent }: { onSpent: () => void }) {
  const { connections } = useApp();
  const { data, error, reload } = useLoad(() => api.get<StudioState>("/pictures/setup"), []);
  const s = data?.setup ?? null;
  const [models, setModels] = useState<PictureModel[] | null>(null);
  const [modelError, setModelError] = useState<string | null>(null);
  const [busy, run] = useAction();
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<{ picture: string; seconds: number; cost: number } | string | null>(null);
  const connectionId = s?.connectionId;
  useEffect(() => {
    if (connectionId === undefined) return;
    let gone = false;
    setModels(null);
    setModelError(null);
    api.post<PictureModel[]>("/pictures/models", { connectionId }).then((list) => !gone && setModels(list), (e: unknown) => !gone && setModelError(errorText(e)));
    return () => { gone = true; };
  }, [connectionId]);
  if (!data) return error ? <Loading error={error} /> : null;
  const choose = (change: Partial<PictureSetup>) => void run(async () => {
    const next = { ...s!, ...change };
    // Another provider has other models: its best one is taken until the owner chooses.
    const model = change.connectionId !== undefined ? ({ openai: "gpt-image-2.6-sunburst", gemini: "gemini-nano-banana-3" }[data.connections.find((c) => c.id === change.connectionId)!.provider] ?? next.model) : next.model;
    setResult(null);
    await api.put("/pictures/setup", { connectionId: next.connectionId, model, quality: next.quality });
    await reload();
  });
  const test = async () => {
    setTesting(true);
    setResult(null);
    try {
      setResult(await api.post("/pictures/test"));
      onSpent();
    } catch (e) {
      setResult(errorText(e));
    }
    setTesting(false);
  };
  const payer = data.connections.find((c) => c.id === s?.connectionId)?.provider;
  const list = models && s && !models.some((m) => m.id === s.model) ? [{ id: s.model, note: "not in the list of your account", qualities: s.qualities }, ...models] : models;
  return (
    <div className="card form-grid">
      <h3 className="wide">Pictures</h3>
      {!s ? <p className="wide">To make pictures, add an AI from OpenAI or Google Gemini above, with an API key. The same key works for text and pictures.{connections.some((c) => c.account) && " A ChatGPT plan cannot make pictures for other apps."}</p> : (
        <>
          <Field label="Made with" help={payer === "gemini" ? "Uses your Google Gemini API key." : "Uses your OpenAI API key, not your ChatGPT plan."}>{(p) => <select {...p} value={s.connectionId} disabled={busy} onChange={(e) => choose({ connectionId: +e.target.value })}>{data.connections.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</select>}</Field>
          <Field label="Picture model" help={modelError ? <span className="bad-text">{modelError}</span> : undefined}>{(p) => <select {...p} value={s.model} disabled={busy} onChange={(e) => choose({ model: e.target.value })}>{(list ?? [{ id: s.model, note: "" }]).map((m) => <option key={m.id} value={m.id}>{m.id}{m.note && ` (${m.note})`}</option>)}</select>}</Field>
          <Field label="Usual quality" help="You can choose another one for each picture.">{(p) => <select {...p} value={s.quality} disabled={busy} onChange={(e) => choose({ quality: e.target.value as Quality })}>{s.qualities.map((q) => <option key={q.id} value={q.id}>{QUALITY_NAME[q.id]}, about {cents(q.cost)} each</option>)}</select>}</Field>
          <div className="wide actions start"><Button busy={testing} disabled={busy} onClick={() => void test()}>{testing ? "Making a test picture" : "Test"}</Button><span className="muted">{testing ? "This can take up to two minutes." : `Makes one small picture for about ${cents(s.qualities[0]!.cost)}.`}</span></div>
          {typeof result === "string" && <div className="wide"><Notice kind="bad">{result}</Notice></div>}
          {result !== null && typeof result === "object" && <div className="wide row"><img className="test-picture" src={result.picture} alt="The test picture: a red apple on a white table" /><Notice kind="good">Pictures work. This one took {result.seconds.toFixed(0)} seconds and cost {showMoney(result.cost)}.</Notice></div>}
        </>
      )}
    </div>
  );
}

const MARK = { pass: "✓", warn: "!", fail: "×", skip: "–" } as const;

function TestRun({ id, plan, onDone }: { id: number; /** There is a sign-in in place of a key. */ plan: boolean; onDone: () => void }) {
  const [checks, setChecks] = useState<CheckResult[]>([]);
  const [report, setReport] = useState<TestReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  // The test starts once, when this part appears. It asks the model something, and that can cost money.
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void api
      .stream<{ check?: CheckResult; report?: TestReport; error?: string }>(`/llm/connections/${id}/test`, {}, (e) => {
        if (e.check) setChecks((c) => [...c, e.check!]);
        if (e.report) setReport(e.report);
        if (e.error) setError(e.error);
      })
      .catch((e: unknown) => setError(errorText(e)))
      .finally(onDone);
  }, [id, onDone]);
  const running = !report && !error;
  const next = CHECK_ORDER.find((c) => !checks.some((x) => x.id === c));
  return (
    <div className="test" aria-live="polite">
      <ul>
        {CHECK_ORDER.map((c) => {
          const r = checks.find((x) => x.id === c);
          return (
            <li key={c} className={r?.status ?? ""}>
              <span className="mark" aria-hidden>{r ? MARK[r.status] : running && c === next ? <span className="spinner" /> : ""}</span>
              <div><strong>{c === "key" && plan ? "Sign-in accepted" : CHECK_LABEL[c]}</strong>{r && <p>{r.message}</p>}</div>
            </li>
          );
        })}
      </ul>
      {report && <Notice kind={report.ok ? "good" : "bad"}>{report.summary}</Notice>}
      {error && <Notice kind="bad">{error}</Notice>}
    </div>
  );
}

const OTHER_KIND = /embed|whisper|tts|speech|transcri|moderation|dall-e|image|realtime|audio|sora|video|rerank|guard|ocr/i;
const TYPE_IT = "\n";

/** Models for text first. Long lists, such as those of OpenRouter, are grouped by the company that made the model. */
function modelGroups(models: ModelInfo[]): [string, ModelInfo[]][] {
  const text = models.filter((m) => !OTHER_KIND.test(m.id));
  const rest = models.filter((m) => OTHER_KIND.test(m.id));
  const maker = (m: ModelInfo) => (m.id.includes("/") ? m.id.split("/").at(-2)!.replace(/^~/, "") : "Other");
  const groups: [string, ModelInfo[]][] = text.length > 40 && text.filter((m) => m.id.includes("/")).length > text.length / 2
    ? [...Map.groupBy(text, maker)].sort(([a], [b]) => a.localeCompare(b))
    : [["Models for text", text]];
  return [...groups, ["For pictures, sound or search", rest] as [string, ModelInfo[]]].filter(([, list]) => list.length);
}

/** begin: a sign-in button on the page was pressed, and its tab is open already. */
function ModelDialog({ providers, connection: c, begin, onClose, onSaved }: { providers: Provider[]; connection: Connection | null; begin?: { provider: string; tab: Window | null }; onClose: () => void; onSaved: (c: Connection) => void }) {
  const { connections } = useApp();
  const [account, setAccount] = useState<AiAccount | null>(c?.account ?? null);
  const [signed, setSigned] = useState<{ ticket: string; hint: string } | null>(null);
  const [f, setF] = useState({
    provider: c?.provider ?? begin?.provider ?? "", label: c?.label ?? "", baseUrl: c?.baseUrl ?? providers.find((p) => p.id === begin?.provider)?.baseUrl ?? "", apiKey: "", model: c?.model ?? "", effort: c?.effort ?? ("auto" as Effort),
    monthlyLimit: num(c?.monthlyLimit), priceIn: num(c?.priceIn), priceOut: num(c?.priceOut), backupId: c?.backupId ? String(c.backupId) : "",
  });
  const [models, setModels] = useState<ModelInfo[] | null>(null);
  const [modelError, setModelError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [typing, setTyping] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const asked = useRef(0);
  const set = (change: Partial<typeof f>) => setF((o) => ({ ...o, ...change }));
  const provider = providers.find((p) => p.id === f.provider);
  const groups = useMemo(() => [...Map.groupBy(providers, (p) => p.group)], [providers]);
  const chosen = models?.find((m) => m.id === f.model);
  const options = useMemo(() => modelGroups(models ?? []), [models]);
  const plan = provider?.signIn === "plan";
  const savedKey = (!!c?.keyHint && c.provider === f.provider) || !!signed;
  const ready = !!provider && (plan ? !!account?.signedIn : !provider.needsKey || !!f.apiKey || savedKey);
  const efforts = chosen?.efforts ? EFFORTS.filter((e) => e === "auto" || chosen.efforts!.includes(e)) : EFFORTS;

  const load = async () => {
    const mine = ++asked.current;
    setLoading(true);
    setModelError(null);
    try {
      const list = await api.post<ModelInfo[]>("/llm/models", { provider: f.provider, baseUrl: f.baseUrl, ...(f.apiKey && { apiKey: f.apiKey }), ...(plan && { accountId: account?.id }), ...(signed && { signIn: signed.ticket }), ...(c && { connectionId: c.id }) });
      // The answer may be for a provider or key that was changed in the meantime.
      if (mine !== asked.current) return;
      setModels(list);
      if (!list.length) setModelError("The provider sent an empty list. Type the model name yourself.");
    } catch (e) {
      if (mine === asked.current) setModelError(errorText(e));
    } finally {
      if (mine === asked.current) setLoading(false);
    }
  };
  // The list appears by itself as soon as it can. After a change of the web address it waits for the button,
  // so that a key is never sent to an address that is only half typed.
  useEffect(() => {
    if (!provider || provider.noModelList || !URL.canParse(f.baseUrl) || f.baseUrl.includes("YOUR-RESOURCE")) return;
    if (f.apiKey ? f.apiKey.length < 16 : !ready) return;
    const timer = setTimeout(() => void load(), f.apiKey ? 700 : 0);
    return () => clearTimeout(timer);
  }, [f.provider, f.apiKey, account?.id, account?.signedIn, signed?.ticket]);
  const pick = (id: string) => {
    const m = models?.find((x) => x.id === id);
    set({ model: id, ...(m?.priceIn !== undefined && { priceIn: String(m.priceIn) }), ...(m?.priceOut !== undefined && { priceOut: String(m.priceOut) }) });
  };
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const body = {
      provider: f.provider, label: f.label, baseUrl: f.baseUrl, model: f.model, effort: efforts.includes(f.effort) ? f.effort : "auto", ...(f.apiKey && { apiKey: f.apiKey }), ...(plan && { accountId: account?.id }), ...(signed && { signIn: signed.ticket }),
      monthlyLimit: parse(f.monthlyLimit), priceIn: parse(f.priceIn), priceOut: parse(f.priceOut), backupId: f.backupId ? +f.backupId : null,
    };
    try {
      onSaved(c ? await api.put<Connection>(`/llm/connections/${c.id}`, body) : await api.post<Connection>("/llm/connections", body));
    } catch (x) {
      setError(errorText(x));
      setBusy(false);
    }
  };
  return (
    <Dialog title={c ? `Edit ${c.label}` : "Add an AI model"} onClose={onClose} wide>
      <form onSubmit={(e) => void submit(e)}>
        <Field label="Provider" help={provider?.note}>{(p) => (
          <select {...p} required value={f.provider} onChange={(e) => { const next = providers.find((x) => x.id === e.target.value); set({ provider: e.target.value, baseUrl: next?.baseUrl ?? "", model: "" }); setSigned(null); asked.current++; setLoading(false); setModels(null); setModelError(null); setTyping(false); }}>
            <option value="" disabled>Choose a provider</option>
            {groups.map(([g, list]) => <optgroup key={g} label={g}>{list.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</optgroup>)}
          </select>
        )}</Field>
        {provider && (
          <>
            {plan && <PlanAccount value={account?.id ?? null} onChange={setAccount} begin={begin?.tab} />}
            {provider.signIn === "key" && <KeySignIn where="openrouter" value={signed} onChange={setSigned} begin={begin?.tab} />}
            {!plan && (provider.editUrl || provider.id === "custom" || !provider.needsKey) && <Field label="Web address of the API">{(p) => <input {...p} required spellCheck={false} value={f.baseUrl} onChange={(e) => set({ baseUrl: e.target.value })} />}</Field>}
            {!plan && !signed && <Field label={provider.needsKey ? "API key" : provider.id === "custom" ? "API key (if the service needs one)" : "API key (usually not needed)"} help={<>{c?.keyHint && `Leave empty to keep the key ending in ${c.keyHint}. `}{provider.keyUrl && <a href={provider.keyUrl} target="_blank" rel="noreferrer">Get a key from {provider.name}</a>}</>}>
              {(p) => <input {...p} type="password" autoComplete="new-password" spellCheck={false} required={provider.needsKey && !c?.keyHint} value={f.apiKey} onChange={(e) => set({ apiKey: e.target.value })} />}
            </Field>}
            <div className="row bottom">
              <Field label="Model" help={modelError ? <span className="bad-text">{modelError}</span> : loading ? "Loading the list of models…" : models?.length ? (typing ? <button type="button" className="link" onClick={() => setTyping(false)}>Choose from the list</button> : `${models.length} ${models.length === 1 ? "model" : "models"} found.`) : provider.noModelList ? "This provider has no list. Type the model name from its website." : plan && !ready ? "Sign in first, and the list of models appears here." : provider.needsKey && !f.apiKey && !savedKey ? "Enter the API key, and the list of models appears here." : "Load the list, or type the exact name."}>
                {(p) => models?.length && !typing ? (
                  <select {...p} required value={f.model} onChange={(e) => { if (e.target.value === TYPE_IT) setTyping(true); else pick(e.target.value); }}>
                    <option value="" disabled>Choose a model</option>
                    {f.model && !chosen && <option value={f.model}>{f.model} (not in the list)</option>}
                    {options.map(([g, list]) => <optgroup key={g} label={g}>{list.map((m) => <option key={m.id} value={m.id}>{m.name === m.id ? m.id : `${m.name} (${m.id})`}</option>)}</optgroup>)}
                    <option value={TYPE_IT}>Type another name…</option>
                  </select>
                ) : <input {...p} required spellCheck={false} autoComplete="off" value={f.model} onChange={(e) => pick(e.target.value)} />}
              </Field>
              {!provider.noModelList && <Button busy={loading} disabled={!ready} onClick={() => void load()}>{models?.length ? "Load again" : "Load models"}</Button>}
            </div>
            <Field label="Effort" help="How long the model thinks before it answers. Models without this setting ignore it.">{(p) => <select {...p} value={efforts.includes(f.effort) ? f.effort : "auto"} onChange={(e) => set({ effort: e.target.value as Effort })}>{efforts.map((e) => <option key={e} value={e}>{EFFORT_LABEL[e]}</option>)}</select>}</Field>
            <details>
              <summary>{plan ? "Name and backup" : "Name, costs and backup"}</summary>
              <div className="form-grid">
                <Field label="Name in this app">{(p) => <input {...p} maxLength={80} placeholder={provider.name} value={f.label} onChange={(e) => set({ label: e.target.value })} />}</Field>
                <Field label="Backup model" help="Used when this one is down or over its limit.">{(p) => <select {...p} value={f.backupId} onChange={(e) => set({ backupId: e.target.value })}><option value="">None</option>{connections.filter((x) => x.id !== c?.id).map((x) => <option key={x.id} value={x.id}>{x.label} ({x.model})</option>)}</select>}</Field>
                {plan ? <p className="wide help">You set the limit for this app in the settings of ChatGPT: <ManageUsage />. A backup model goes on working when your plan has reached its limit.</p> : <>
                <Field label="Price per million tokens in (USD)" help="From the provider's price list.">{(p) => <input {...p} type="number" min="0" step="any" value={f.priceIn} onChange={(e) => set({ priceIn: e.target.value })} />}</Field>
                <Field label="Price per million tokens out (USD)">{(p) => <input {...p} type="number" min="0" step="any" value={f.priceOut} onChange={(e) => set({ priceOut: e.target.value })} />}</Field>
                <Field label="Monthly limit (USD)" help="The app stops using the model at this estimate. It needs the prices.">{(p) => <input {...p} type="number" min="0" step="any" value={f.monthlyLimit} onChange={(e) => set({ monthlyLimit: e.target.value })} />}</Field></>}
              </div>
            </details>
          </>
        )}
        {error && <Notice kind="bad">{error}</Notice>}
        <div className="actions"><Button onClick={onClose}>Cancel</Button><Button kind="primary" type="submit" busy={busy} disabled={!provider || (plan && !ready)}>Save and test</Button></div>
      </form>
    </Dialog>
  );
}
const num = (n: number | null | undefined) => (n === null || n === undefined ? "" : String(n));
const parse = (s: string) => (s.trim() === "" ? null : Number(s));

function Publishing() {
  const { settings, saveSettings, state } = useApp();
  const [busy, run] = useAction();
  const toast = useToast();
  const [late, setLate] = useState(String(settings.lateMinutes));
  const zones = useMemo(() => Intl.supportedValuesOf("timeZone"), []);
  const save = (change: Partial<AppSettings>) => void run(async () => { await saveSettings(change); toast("Saved."); });
  return (
    <section className="card" aria-labelledby="pub">
      <h2 id="pub">Publishing</h2>
      <Field label="Time zone of the business" help="Planned posts keep their moment when you change this. Only the displayed time changes.">{(p) => <select {...p} value={settings.timezone} disabled={busy} onChange={(e) => save({ timezone: e.target.value })}>{!zones.includes(settings.timezone) && <option>{settings.timezone}</option>}{zones.map((z) => <option key={z} value={z}>{z.replaceAll("_", " ")}</option>)}</select>}</Field>
      <form className="row bottom" onSubmit={(e) => { e.preventDefault(); save({ lateMinutes: Number(late) }); }}>
        <Field label="Ask me when a post is late by more than (minutes)" help={state.mode === "computer" ? "Posts can be late when this computer was off." : "Posts can be late when the server was off."}>{(p) => <input {...p} type="number" min={5} max={10080} required value={late} onChange={(e) => setLate(e.target.value)} />}</Field>
        <Button type="submit" busy={busy} disabled={late === String(settings.lateMinutes)}>Save</Button>
      </form>
      <label className="choice"><input type="checkbox" checked={settings.checkFacts} disabled={busy} onChange={(e) => save({ checkFacts: e.target.checked })} /> <span>Let the AI check the facts before you approve a post<br /><span className="help">It compares opening hours, prices, dates and offers with your Business page, and warns you when something does not match. Every new version of a post is checked once, which costs a little at your AI provider. Links, dates and strong words are always checked, for free.</span></span></label>
      <label className="choice"><input type="checkbox" checked={settings.allowRestricted} disabled={busy} onChange={(e) => save({ allowRestricted: e.target.checked })} /> <span>Allow networks where sanctions rules may apply, such as VK in Russia<br /><span className="muted">Check first that your business may use them. The rules depend on your country.</span></span></label>
      <p className="muted long">Your data is stored in {settings.dataDir}. Back up this folder, including the key file in it, and keep the copy private.</p>
    </section>
  );
}

/** On the computer: connects the server, so that finished tools can be installed there. */
function YourServer() {
  const { data, error, reload } = useLoad(() => api.get<LinkState>("/link"), []);
  const [f, setF] = useState({ url: "", code: "" });
  const [busy, run] = useAction();
  const toast = useToast();
  if (!data) return <Loading error={error} />;
  if (data.server) {
    return (
      <>
      <MoveOut name={data.server.name} />
      <section className="card" aria-labelledby="server">
        <h2 id="server">Your server</h2>
        <p>Connected to <a href={data.server.url} target="_blank" rel="noreferrer">{data.server.name}</a> since {showMoment(data.server.since)}. You can also move single tools: when you keep one, the app asks whether to install it there.</p>
        <div className="actions start"><ConfirmButton kind="normal" busy={busy} question={`Disconnect ${data.server.name}? Nothing is deleted there.`} confirm="Disconnect" onConfirm={() => void run(async () => { await api.delete("/link"); await reload(); toast("Disconnected."); })}>Disconnect</ConfirmButton></div>
      </section>
      </>
    );
  }
  return (
    <section className="card" aria-labelledby="server">
      <h2 id="server">Your server</h2>
      <p>Your posts go out only while this computer is on. A server is a small rented computer that never sleeps. When the app runs there too, you can move everything to it with one button, and back.</p>
      <details><summary>I have no server yet</summary>
        <ol>
          <li>Rent a small Linux server (VPS) with Ubuntu and at least 2 GB of memory. Most companies that sell web addresses offer one for a few pounds, euros or dollars a month.</li>
          <li>Give it an address, for example desk.your-website.com. Where you bought your web address, add an A record with the number of the server.</li>
          <li>Install the app there. The file docs/server.md, which comes with the app, has every line to copy.</li>
        </ol>
      </details>
      <h3>Connect it</h3>
      <ol className="guide"><li>Open the app on your server and sign in.</li><li>There, open Settings, then Your computer, and press Show a code.</li><li>Type the address of the server and the code here.</li></ol>
      <form onSubmit={(e) => { e.preventDefault(); void run(async () => { await api.post("/link", f); await reload(); toast("Your server is connected."); }); }}>
        <Field label="Address of your server">{(p) => <input {...p} required inputMode="url" autoComplete="off" spellCheck={false} placeholder="https://marketing.example.com" value={f.url} onChange={(e) => setF({ ...f, url: e.target.value })} />}</Field>
        <Field label="Code">{(p) => <input {...p} required autoComplete="off" spellCheck={false} placeholder="ABCDE-FGHJK" value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} />}</Field>
        <div className="actions start"><Button kind="primary" type="submit" busy={busy}>Connect</Button></div>
      </form>
    </section>
  );
}

/** On the server: lets a computer install tools here. */
function YourComputer() {
  const { data, error, reload } = useLoad(() => api.get<LinkState>("/link"), []);
  const [code, setCode] = useState<{ code: string; until: number } | null>(null);
  const [busy, run] = useAction();
  if (!data) return <Loading error={error} />;
  return (
    <section className="card" aria-labelledby="computer">
      <h2 id="computer">Your computer</h2>
      <p>A connected computer can move everything here and bring it back, or install single tools. So connect only your own.</p>
      {code ? <><p>Type this code in the app on your computer: Settings, Your server.</p><p className="code">{code.code}</p><p className="muted">It works once, until {showMoment(code.until)}.</p><div className="actions start"><Button onClick={() => { setCode(null); void reload(); }}>Done</Button></div></>
        : <div className="actions start"><Button kind="primary" busy={busy} onClick={() => void run(async () => setCode(await api.post("/devices/code")))}>Show a code</Button></div>}
      {data.devices.length > 0 && <h3>Connected</h3>}
      <ul className="list">{data.devices.map((d) => <li key={d.id} className="row"><strong className="grow">{d.name}</strong><span className="muted">{d.seenAt ? `Last used ${showMoment(d.seenAt)}` : "Not used yet"}</span><ConfirmButton busy={busy} question={`Disconnect ${d.name}? It can no longer install tools here or bring everything back.`} confirm="Disconnect" onConfirm={() => void run(async () => { await api.delete(`/devices/${d.id}`); await reload(); })}>Disconnect</ConfirmButton></li>)}</ul>
      <EmptyServer />
    </section>
  );
}

function NoMoreEmail() {
  type OptOut = { address: string; at: number; source: string };
  const { data, error, set } = useLoad(() => api.get<OptOut[]>("/optouts"), []);
  const [address, setAddress] = useState("");
  const [busy, run] = useAction();
  if (!data) return <Loading error={error} />;
  return (
    <section className="card" aria-labelledby="stop">
      <h2 id="stop">People who get no email</h2>
      <p>The app never writes to these addresses, whichever tool or channel asks for it. If someone answers a promotion with “stop”, add them here.</p>
      <form className="row bottom" onSubmit={(e) => { e.preventDefault(); void run(async () => { set(await api.post("/optouts", { address })); setAddress(""); }); }}>
        <Field label="Email address">{(p) => <input {...p} type="email" required autoComplete="off" value={address} onChange={(e) => setAddress(e.target.value)} />}</Field>
        <Button type="submit" busy={busy}>Add</Button>
      </form>
      {!data.length && <p className="muted">Nobody yet.</p>}
      <ul className="list">{data.map((o) => <li key={o.address} className="row"><span className="grow">{o.address}</span><span className="muted">{o.source === "owner" ? "Added by you" : "Asked to stop"}, {showMoment(o.at)}</span><ConfirmButton busy={busy} question={`Allow email to ${o.address} again? Do this only if they asked for it.`} confirm="Allow again" onConfirm={() => void run(async () => set(await api.post("/optouts/remove", { address: o.address })))}>Remove</ConfirmButton></li>)}</ul>
    </section>
  );
}

function LoginSettings() {
  const { state } = useApp();
  const [f, setF] = useState({ current: "", next: "" });
  const [busy, run] = useAction();
  const toast = useToast();
  return (
    <section className="card" aria-labelledby="login">
      <h2 id="login">Login</h2>
      <p>You are signed in as <strong>{state.user}</strong>.</p>
      <form onSubmit={(e) => { e.preventDefault(); void run(async () => { await api.post("/auth/password", f); setF({ current: "", next: "" }); toast("Password changed. Other devices were signed out."); }); }}>
        <Field label="Current password">{(p) => <input {...p} type="password" required autoComplete="current-password" value={f.current} onChange={(e) => setF({ ...f, current: e.target.value })} />}</Field>
        <Field label="New password" help="At least 10 characters.">{(p) => <input {...p} type="password" required minLength={10} autoComplete="new-password" value={f.next} onChange={(e) => setF({ ...f, next: e.target.value })} />}</Field>
        <div className="actions start"><Button type="submit" busy={busy}>Change password</Button><Button kind="quiet" onClick={() => void run(async () => { await api.post("/auth/logout"); location.assign("/"); })}>Sign out</Button></div>
      </form>
    </section>
  );
}

const ACTION: Record<string, string> = {
  "account.created": "created the login", "password.changed": "changed the password", "business.added": "added a business", "business.deleted": "deleted a business",
  "account.connected": "connected a channel", "account.renewed": "renewed the login of a channel", "account.removed": "disconnected a channel", "brain.saved": "saved the business profile", "post.created": "created a post", "post.changed": "changed a post",
  "post.approved": "approved a post", "post.withdrawn": "took back an approval", "post.deleted": "deleted a post", "channel.sent": "published a post", "channel.problem": "had a problem publishing",
  "channel.send": "asked to send again", "channel.posted": "marked a post as online", "channel.skip": "skipped a channel", "results.entered": "entered the numbers of a post", "signup.on": "opened the newsletter form", "signup.off": "closed the newsletter form", "signup.confirmed": "signed up for the newsletter", "regular.thanked": "thanked a regular", "inbox.answered": "answered a comment", "inbox.problem": "had a problem with an answer", "learn.auto_on": "switched on the weekly look for ideas", "learn.auto_off": "switched off the weekly look for ideas", "learn.lessons": "explained strong posts", "learn.questions": "made the list of what people ask", "learn.again": "wrote an old post new", "inbox.auto_on": "let the AI read new comments by itself", "inbox.auto_off": "stopped the AI from reading comments by itself", "publishing.stopped": "stopped all publishing", "publishing.resumed": "started publishing again",
  "picture.made": "made a picture", "picture.deleted": "deleted a picture", "upload.deleted": "deleted an uploaded file", "music.deleted": "deleted music", "editor.connected": "connected the photo and video editor", "editor.chosen": "chose the photo and video editor", "editor.removed": "removed the key of the photo and video editor", "pictures.setup": "chose the AI for pictures", "video.made": "made a video", "video.voice": "let a voice speak for a video", "video.deleted": "deleted a video", "tool.built": "built a tool", "tool.added": "added a tool", "tool.switched": "switched a tool to a version", "tool.deleted": "deleted a tool", "tool.on": "switched on a tool", "tool.off": "switched off a tool", "tool.moved": "moved a tool to the server",
  "tool.unattended": "allowed a tool to send by itself", "tool.sent": "sent something with a tool", "optout.added": "added a person who gets no email", "optout.removed": "allowed email to a person again",
  "contacts.imported": "added people from a file", "contact.deleted": "deleted a contact", "followup.sent": "sent an email to contacts", "followup.auto_on": "let an email go out by itself",
  "move.out": "moved everything to the server", "move.back": "brought everything back to the computer", "move.arrived": "moved everything here", "move.emptied": "emptied this server", "move.woken": "used the old copy again",
  "server.connected": "connected the server", "server.disconnected": "disconnected the server", "computer.connected": "connected a computer", "computer.disconnected": "disconnected a computer",
  "app.update": "started an update of the app",
  "wifi.on": "let other devices in the Wi-Fi open the app", "wifi.off": "let only this computer open the app", "phone.connected": "connected a phone", "phone.disconnected": "disconnected the phone", "idea.sent": "sent an idea for a post",
  "slots.changed": "changed the posting times of a channel", "film.heard": "had written down what is said in a video", "film.changed": "changed the subtitles of a video", "film.suggested": "asked for short clips from a video", "film.clip": "made a short clip from a video", "film.deleted": "deleted the words of a video", "trends.found": "looked for news that fits the business", "trends.auto_on": "allowed the search for fitting news by itself", "trends.auto_off": "switched off the search for fitting news by itself", "trends.added": "added a website with news", "trends.removed": "removed a website with news", "own_news.added": "added a website or YouTube channel for new drafts", "own_news.removed": "removed a website or YouTube channel for new drafts", "own_news.draft": "prepared a post about a new article or video", "post.spoken": "spoke a post", "digest.settings": "changed when the report comes",
};
const ACTOR: Record<string, string> = { user: "You", phone: "You, on your phone,", agent: "The assistant", publisher: "The app", tool: "A schedule", reader: "A reader", computer: "Your computer" };

function Activity() {
  const { networkById, tools } = useApp();
  const { data, error } = useLoad(() => api.get<{ at: number; actor: string; action: string; detail: string }[]>("/activity"), []);
  if (!data) return <Loading error={error} />;
  return (
    <section aria-labelledby="act">
      <h2 id="act">Activity</h2>
      <p className="muted">The last 100 things that happened in this business and in the app itself.</p>
      <ul className="list">
        {data.map((a, i) => {
          const d = (JSON.parse(a.detail || "{}") ?? {}) as { network?: string; label?: string; id?: number | string; version?: number; name?: string; url?: string };
          return <li key={i} className="row"><span className="when">{showMoment(a.at)}</span><span className="grow">{ACTOR[a.actor] ?? a.actor} {ACTION[a.action] ?? a.action}</span><span className="muted">{[d.network && (networkById.get(d.network)?.name ?? d.network), d.label, a.action.startsWith("tool.") && (tools.find((t) => t.id === d.id)?.name ?? String(d.id)), d.version && `version ${d.version}`, d.name, d.url].filter(Boolean).join(", ")}</span></li>;
        })}
      </ul>
    </section>
  );
}
