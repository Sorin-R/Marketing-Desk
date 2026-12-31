import { useState } from "react";
import type { ToolDetail, ToolRequestView, ToolSummary } from "../../shared/tools.ts";
import { api } from "../api.ts";
import { go, Link } from "../router.tsx";
import { askChat, Needs, RequestCard, ToolBadge } from "../tools.tsx";
import { Title } from "../title.tsx";
import { Badge, Button, Loading, useAction, useLoad } from "../ui.tsx";

export interface ToolList { tools: ToolSummary[]; waiting: ToolRequestView[]; examples: { id: string; name: string; description: string; added: boolean }[] }

export function Tools() {
  const { data, error, reload } = useLoad(() => api.get<ToolList>("/tools"), []);
  const [text, setText] = useState("");
  const [busy, run] = useAction();
  if (!data) return <Loading error={error} />;
  const add = (work: () => Promise<ToolDetail>) => void run(async () => go(`/tools/${(await work()).id}/try`));
  const examples = data.examples.filter((e) => !e.added);
  return (
    <>
      <Title help="tools">Tools</Title>
      <form className="card ai" onSubmit={(e) => { e.preventDefault(); askChat(text.trim(), true); }}>
        <h2><label htmlFor="new-tool">What should the new tool do?</label></h2>
        <textarea id="new-tool" rows={2} required maxLength={4000} placeholder="Add a tool to send promotions by email" value={text} onChange={(e) => setText(e.target.value)} aria-describedby="new-tool-help" />
        <p id="new-tool-help" className="help">The assistant asks a few questions, shows you a plan, and then builds and tests the tool. You try it before you keep it.</p>
        <div className="actions start"><Button kind="primary" type="submit" disabled={!text.trim()}>Build it in the chat</Button></div>
      </form>

      {data.waiting.length > 0 && (
        <section aria-labelledby="waiting">
          <h2 id="waiting">Waits for your yes</h2>
          <div className="cards">{data.waiting.map((r) => <RequestCard key={r.id} request={r} onChange={() => void reload()} />)}</div>
        </section>
      )}

      <section aria-labelledby="mine">
        <h2 id="mine">Your tools</h2>
        {!data.tools.length && <p className="muted">You have no tools yet.</p>}
        <div className="cards">
          {data.tools.map((t) => (
            <article key={t.id} className="card">
              <div className="row"><h3 className="grow">{t.name}</h3>{t.blocked ? <Badge tone="bad">{t.version === null ? "Blocked by the checks" : "New version blocked"}</Badge> : t.draft !== null && t.version !== null && <Badge tone="warn">New version to try</Badge>}{(t.version !== null || !t.blocked) && <ToolBadge status={t.status} />}</div>
              <p>{t.description}</p>
              {t.status === "on" && <Needs list={t.needs} />}
              <div className="actions start">
                {t.version !== null && <Link to={`/tools/${t.id}`} className={`button ${t.draft === null || t.blocked ? "primary" : ""}`}>Open</Link>}
                {t.draft !== null && <Link to={`/tools/${t.id}/try`} className={`button ${t.blocked ? "" : "primary"}`}>{t.blocked ? "See the details" : "Try it"}</Link>}
                {t.version !== null && <Link to={`/tools/${t.id}/manage`} className="button quiet">Manage</Link>}
              </div>
            </article>
          ))}
        </div>
      </section>

      {examples.length > 0 && (
        <section aria-labelledby="ready">
          <h2 id="ready">Ready-made tools</h2>
          <div className="cards">
            {examples.map((e) => (
              <article key={e.id} className="card"><h3>{e.name}</h3><p>{e.description}</p><div className="actions start"><Button busy={busy} onClick={() => add(() => api.post(`/tools/examples/${e.id}`))}>Test and try it</Button></div></article>
            ))}
          </div>
        </section>
      )}

      <section aria-labelledby="file">
        <h2 id="file">Add a tool from a file</h2>
        <p>Someone gave you a tool, or you found one on GitHub? It goes through the same checks, and you see what it may access before you keep it.</p>
        <label className={`button upload ${busy ? "busy" : ""}`}>Choose a .tool.json file
          <input type="file" accept=".json,application/json" disabled={busy} onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) add(async () => {
              let content: unknown;
              try {
                content = JSON.parse(await file.text());
              } catch {
                throw new Error("This file is not a tool. Choose a file that ends in .tool.json.");
              }
              return api.post("/tools/import", { package: content });
            });
          }} />
        </label>
      </section>
    </>
  );
}
