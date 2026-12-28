import { useState } from "react";
import { type AskedQuestion, type AskedRun, type AskedView, EVERY_DAYS, LONGEST_QUESTION, MOST_QUESTIONS, MOST_TIMES } from "../shared/asked.ts";
import { api } from "./api.ts";
import { useWaiting } from "./cards.tsx";
import { Chart, ChartCard, Legend, type Series, type TableOf } from "./charts.tsx";
import { showMoney } from "./format.ts";
import { Icon } from "./icons.tsx";
import { Markdown } from "./Markdown.tsx";
import { Link } from "./router.tsx";
import { Badge, Button, ConfirmButton, Dialog, Loading, Menu, Notice, Segments, useAction, useLoad, useToast } from "./ui.tsx";
import { Out, showDay } from "./watching.tsx";

/** What AI assistants answer when customers ask them for a recommendation, and who is named how often. */
export function AiAnswers() {
  const [shown, setShown] = useState<number | null>(null);
  const [open, setOpen] = useState(false);
  const { data, error, set, reload } = useLoad(() => api.get<AskedView>(`/competitors/asked${shown ? `?run=${shown}` : ""}`), [shown]);
  const [busy, run] = useAction();
  useWaiting(!!data?.working, reload);
  if (!data) return <Loading error={error} />;
  const { setup, models, working, run: r, rough } = data;
  const on = models.filter((m) => m.on), sum = setup.questions.length * setup.times * on.length;
  const cost = on.every((m) => m.plan) ? "It uses your subscription." : rough ? `Our rough guess is ${showMoney(rough[0])} to ${showMoney(rough[1])} at your AI provider.` : "The price is not known, because your AI model has no price in Settings.";
  const ask = () => { setShown(null); void run(async () => set(await api.post<AskedView>("/competitors/asked"))); };
  if (!models.length) return (
    <div className="card stack"><Intro />{data.hasAi ? <p>None of your AI models can search the web. <Link to="/settings">Add one from OpenAI, Claude or OpenRouter</Link></p> : <p><Link to="/settings">Add an AI model first</Link></p>}</div>
  );
  return (
    <div className="asked">
      {!setup.questions.length ? (
        <div className="card stack"><Intro /><div className="actions start"><Button kind="primary" onClick={() => setOpen(true)}>Choose the questions</Button></div></div>
      ) : (
        <div className="row between">
          <p className="muted">{setup.questions.length} {setup.questions.length === 1 ? "question" : "questions"}, each {setup.times === 1 ? "once" : `${setup.times} times`} to {on.map((m) => m.label).join(" and ")}{data.next ? `. Next time by itself on ${showDay(data.next)}` : ""}</p>
          <div className="toolbar no-print">
            {data.history.length > 1 && r && <Menu label={`Answers of ${showDay(r.at)}. Change`} className="button normal choose" button={<><span className="grow">{showDay(r.at)}</span><Icon name="down" /></>} groups={[{ items: data.history.toReversed().map((h) => ({ key: String(h.id), label: showDay(h.at), note: `${h.of} answers`, on: h.id === r.id, pick: () => setShown(h.id) })) }]} />}
            <Button onClick={() => setOpen(true)}><Icon name="settings" />Questions</Button>
            {!working && <ConfirmButton kind="normal" tone="primary" busy={busy} confirm="Ask now" onConfirm={ask} question={`The app asks for ${sum} answers, each with a search in the web. ${cost}`}>Ask now</ConfirmButton>}
          </div>
        </div>
      )}
      {data.waits && <Notice>{data.waits}</Notice>}
      {working && (
        <div className="card stack" role="status">
          <div className="row between"><span><span className="spinner" aria-hidden /> <strong>Asking, {working.done} of {working.of} answers are here</strong></span><Button kind="quiet" busy={busy} onClick={() => void run(async () => set(await api.post<AskedView>("/competitors/asked/stop")))}>Cancel</Button></div>
          <progress value={working.done} max={working.of} aria-label="Answers" />
          <p className="help">You can leave this page. The answers that are here are kept.</p>
        </div>
      )}
      {r?.problem && !working && <Notice kind="warn" title={`${r.answers} of ${r.planned} answers are here`}><p>{r.problem}</p>{r.answers < r.planned && <button type="button" className="link" disabled={busy} onClick={() => void run(async () => set(await api.post<AskedView>(`/competitors/asked/${r.id}`)))}>Ask the rest</button>}</Notice>}
      {r && r.answers > 0 && <Run key={r.id} r={r} set={set} history={data.history} />}
      {r && !working && <div className="row between"><p className="help">{r.cost ? `These answers cost ${showMoney(r.cost)}.` : ""}</p><ConfirmButton confirm="Remove" busy={busy} question={`The answers of ${showDay(r.at)} are deleted, also from the history. This cannot be undone.`} onConfirm={() => { setShown(null); void run(async () => set(await api.delete<AskedView>(`/competitors/asked/${r.id}`))); }}>Remove these answers</ConfirmButton></div>}
      {open && <Setup data={data} set={set} onClose={() => setOpen(false)} />}
    </div>
  );
}

const Intro = () => (
  <>
    <h2>Does an AI recommend you?</h2>
    <p>More and more people ask ChatGPT and others where to buy something. The app asks the questions of your customers for you, each several times, and counts who is named: you, your competitors, and businesses that you may not know yet.</p>
  </>
);

const share = (n: number, of: number) => (of ? Math.round((n / of) * 100) : 0);
const FEW = 8;

function Run({ r, set, history }: { r: AskedRun; set: (v: AskedView) => void; history: AskedView["history"] }) {
  const [every, setEvery] = useState(false);
  const own = r.who.find((w) => w.own), best = r.who.find((w) => !w.own), silent = r.questions.filter((q) => q.of > 0 && q.own === 0);
  const top = Math.max(...r.who.map((w) => w.named), 1), pages = Math.max(...r.sources.map((s) => s.answers), 1);
  return (
    <>
      <div className="tiles">
        <div className="tile"><span className="name">You are named in</span><span className="big">{own?.named ?? 0} of {r.answers}</span><span className="then">answers</span></div>
        <div className="tile"><span className="name">{best ? "Named most often of the others" : "Nobody else is named"}</span><span className="big">{best ? `${best.named} of ${r.answers}` : "–"}</span><span className="then">{best?.name}</span></div>
        <div className="tile"><span className="name">Questions without you</span><span className="big">{silent.length} of {r.questions.length}</span><span className="then">{silent.length ? "No answer named you there" : "You are named for every question"}</span></div>
      </div>
      <div className="board two even">
        <ChartCard title="Who is named" help={`In how many of the ${r.answers} answers. The app counts the names itself.`}>
          <ul className="versus">
            {(every ? r.who : r.who.slice(0, FEW)).map((w) => (
              <li key={w.key}><div>
                <span className="who">{w.competitorId !== null ? <Link to={`/competitors/${w.competitorId}`}>{w.name}</Link> : w.name} {w.own ? <Badge tone="info">You</Badge> : w.competitorId === null && <span className="muted">not on your list</span>}</span><b>{w.named}</b>
                <span className="track" aria-hidden><i style={{ width: `${w.named ? Math.max(1, (w.named / top) * 100) : 0}%`, background: w.own ? "var(--c2)" : "var(--chart)" }} /></span>
              </div></li>
            ))}
          </ul>
          {r.who.length > FEW && <button type="button" className="link no-print" onClick={() => setEvery(!every)}>{every ? "Show fewer" : `Show all ${r.who.length}`}</button>}
        </ChartCard>
        <ChartCard title="Websites that the AI read" help="In how many answers. Whoever is described well there is named more easily.">
          {r.sources.length ? (
            <ul className="versus">
              {r.sources.slice(0, FEW + 2).map((s) => (
                <li key={s.host}><div>
                  <span className="who"><Out to={s.url}>{s.host}</Out> {s.whose === "own" ? <Badge tone="info">Yours</Badge> : s.whose && <span className="muted">{s.whose}</span>}</span><b>{s.answers}</b>
                  <span className="track" aria-hidden><i style={{ width: `${Math.max(1, (s.answers / pages) * 100)}%`, background: s.whose === "own" ? "var(--c2)" : "var(--chart)" }} /></span>
                </div></li>
              ))}
            </ul>
          ) : <p className="muted">The AI answered without reading a website.</p>}
        </ChartCard>
      </div>
      <History history={history} who={r.who} />
      <section aria-labelledby="asked-questions">
        <h2 id="asked-questions">The questions</h2>
        <div className="stack">{r.questions.map((q) => <Question key={q.text} q={q} set={set} />)}</div>
      </section>
      <p className="help">The app asks the AI models directly, each time anew. The ChatGPT app, Google and others can answer differently, also because they know who is asking and where. So look at the direction over months, not at a single number.</p>
    </>
  );
}

function Question({ q, set }: { q: AskedQuestion; set: (v: AskedView) => void }) {
  const [busy, run] = useAction();
  const toast = useToast();
  const names = q.who.filter((w) => !w.own && w.named > 0);
  return (
    <details className="card question">
      <summary><span className="grow"><strong>{q.text}</strong><span className="of muted">{names.length ? names.slice(0, 5).map((w) => `${w.name} ${w.named}`).join(", ") : "Nobody else is named"}</span></span>{q.of > 0 && <Badge tone={q.own * 2 >= q.of ? "good" : q.own ? "plain" : "warn"}>You {q.own} of {q.of}</Badge>}</summary>
      <div className="stack">
        {q.answers.map((a, i) => (
          <article key={a.id} className="answer">
            <p className="muted">Answer {i + 1}, {a.model}{a.names.length ? `. Names ${a.names.join(", ")}` : ". Names nobody"}</p>
            <Markdown text={a.text} />
            {a.sources.length > 0 && <p className="muted small">Read: {a.sources.slice(0, 8).map((s, n) => <span key={s.host}>{n > 0 && ", "}<Out to={s.url}>{s.host}</Out></span>)}</p>}
          </article>
        ))}
        {q.of > 0 && <div className="actions start no-print"><Button busy={busy} onClick={() => void run(async () => { set(await api.post<AskedView>("/competitors/asked/plan", { question: q.text })); toast("It is in the next weekly plan."); })}>Answer it in a post, with the next weekly plan</Button></div>}
      </div>
    </details>
  );
}

const COLOURS = ["var(--c2)", "var(--c1)", "var(--c3)", "var(--c4)"];
/** In percent of the answers, because the number of questions can change. */
function History({ history, who }: { history: AskedView["history"]; who: AskedRun["who"] }) {
  if (history.length < 2) return null;
  const own = who.filter((w) => w.own), some = [...own, ...who.filter((w) => !w.own).slice(0, 4 - own.length)];
  const series: Series[] = some.map((w, i) => ({ key: w.key, name: w.name, color: COLOURS[i + (own.length ? 0 : 1)]! }));
  const table: TableOf = { head: ["Asked on", "Answers", ...some.map((w) => w.name)], rows: history.map((h): TableOf["rows"][number] => [showDay(h.at), h.of, ...some.map((w) => `${share(h.named[w.key] ?? 0, h.of)}%`)]).toReversed() };
  return (
    <ChartCard title="Over time" help="In how many of 100 answers each one is named" table={table} legend={<Legend series={series} />}>
      <Chart kind="lines" unit="percent" zero height={190} label="Named in percent of the answers, over time" series={series} points={history.map((h) => ({ short: showDay(h.at), title: showDay(h.at), note: `${h.of} answers`, values: some.map((w) => share(h.named[w.key] ?? 0, h.of)) }))} />
    </ChartCard>
  );
}

function Setup({ data, set, onClose }: { data: AskedView; set: (v: AskedView) => void; onClose: () => void }) {
  const { setup, models } = data;
  const [list, setList] = useState(setup.questions.length ? setup.questions : [""]);
  const [times, setTimes] = useState(setup.times);
  const [on, setOn] = useState(models.filter((m) => m.on).map((m) => m.id));
  const [monthly, setMonthly] = useState(setup.monthly);
  const [busy, run] = useAction(), [thinking, think] = useAction();
  const real = list.filter((q) => q.trim()).length;
  const suggest = () => void think(async () => {
    const { questions } = await api.post<{ questions: string[] }>("/competitors/asked/suggest");
    setList((now) => [...new Set([...now.filter((q) => q.trim()), ...questions])].slice(0, MOST_QUESTIONS));
  });
  const save = () => void run(async () => { set(await api.put<AskedView>("/competitors/asked", { questions: list.filter((q) => q.trim()), times, models: on, monthly })); onClose(); });
  return (
    <Dialog title="Questions of your customers" wide onClose={onClose}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); save(); }}>
        <p className="muted">Write what a customer asks who does not know you yet. Say the town if you serve one place. Leave out all names of businesses.</p>
        <ul className="ask-list">{list.map((q, i) => (
          <li key={i} className="row"><input className="grow" aria-label={`Question ${i + 1}`} value={q} maxLength={LONGEST_QUESTION} placeholder="Where can I get a good soup for lunch in Leith?" onChange={(e) => setList(list.with(i, e.target.value))} />
            <button type="button" className="icon-button" aria-label={`Remove question ${i + 1}`} onClick={() => setList(list.length > 1 ? list.toSpliced(i, 1) : [""])}><Icon name="close" /></button></li>
        ))}</ul>
        <div className="actions start">
          {list.length < MOST_QUESTIONS && <Button kind="quiet" onClick={() => setList([...list, ""])}><Icon name="plus" />Another question</Button>}
          {data.hasAi && !data.describe && real < MOST_QUESTIONS && <Button kind="quiet" busy={thinking} onClick={suggest}>Let my AI suggest some</Button>}
          {data.describe && <Link to="/business">Describe your business, then your AI can suggest questions</Link>}
        </div>
        <div className="field"><span className="label">How often each question is asked</span><Segments label="How often each question is asked" value={times} options={Array.from({ length: MOST_TIMES }, (_, i) => [i + 1, String(i + 1)] as const)} onChange={setTimes} /><p className="help">No two answers are the same. Three times gives a fair picture.</p></div>
        {models.length > 1 && <fieldset className="stack"><legend>Who is asked</legend>{models.map((m) => (
          <label key={m.id} className="choice"><input type="checkbox" checked={on.includes(m.id)} onChange={(e) => setOn(e.target.checked ? [...on, m.id] : on.filter((x) => x !== m.id))} /><span>{m.label} <span className="muted">{m.model}{m.plan ? ", with your subscription" : ""}</span></span></label>
        ))}</fieldset>}
        <label className="choice"><input type="checkbox" checked={monthly} onChange={(e) => setMonthly(e.target.checked)} /><span>Ask again every {EVERY_DAYS} days <span className="muted">It counts towards your monthly limit for the AI on this page.</span></span></label>
        <div className="actions"><Button onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={busy} disabled={!real || !on.length}>Save</Button></div>
      </form>
    </Dialog>
  );
}
