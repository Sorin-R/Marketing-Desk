import { type FormEvent, useEffect, useRef, useState } from "react";
import { type AiAppsView, MCP_NAME, MOST_AI_KEYS } from "../shared/ai-apps.ts";
import { api } from "./api.ts";
import { showMoment } from "./format.ts";
import { Copy } from "./guide.tsx";
import { Copy as CopyIt } from "./pages/Chat.tsx";
import { Badge, Button, ConfirmButton, Field, Loading, Notice, Segments, useAction, useLoad } from "./ui.tsx";

/** Lets Claude, ChatGPT and other AI apps look into this business. They cannot change anything. */

const APPS = [["desktop", "Claude app"], ["code", "Claude Code"], ["chatgpt", "ChatGPT app or Codex"], ["other", "Another app"]] as const;
type AppId = (typeof APPS)[number][0];
/** Windows paths have signs that mean something else inside JSON and TOML. */
const quoted = (s: string) => JSON.stringify(s);

export function AiAppsSettings() {
  const { data, error, set } = useLoad(() => api.get<AiAppsView>("/ai-apps"), []);
  const [name, setName] = useState("");
  const [fresh, setFresh] = useState<string | null>(null);
  const [busy, run] = useAction();
  if (!data) return <Loading error={error} />;
  const full = data.keys.length >= MOST_AI_KEYS;
  const add = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      const made = await api.post<{ key: string; view: AiAppsView }>("/ai-apps", { name });
      set(made.view);
      setFresh(made.key);
      setName("");
    });
  };
  return (
    <>
      <section className="card stack" aria-labelledby="ai-apps">
        <h2 id="ai-apps">Other AI apps</h2>
        <p>Ask about your business in Claude, ChatGPT or another AI app on your computer. For example: “How did my posts do last week?” or “What did my competitors change in November?”</p>
        <div className="two-lists">
          <div><h3>They can read</h3><ul>{data.sees.map((s) => <li key={s}>{s}</li>)}</ul></div>
          <div><h3>They cannot</h3><ul><li>Write, change, approve or publish a post</li><li>See your keys, passwords, messages or customers</li><li>See your other businesses</li></ul></div>
        </div>
        <Notice>What such an app reads goes to the company behind it, such as Anthropic or OpenAI.</Notice>
      </section>
      <section className="card stack" aria-labelledby="ai-keys">
        <h2 id="ai-keys">Keys</h2>
        {data.keys.length > 0 && <ul className="plain-list">{data.keys.map((k) => (
          <li key={k.id} className="row between">
            <span><strong>{k.name}</strong> {k.usedAt ? <Badge tone="good">Connected</Badge> : <Badge tone="plain">Not used yet</Badge>}<span className="block muted">{k.usedAt ? `${k.app ? `${k.app}, last ` : "Last "}used ${showMoment(k.usedAt)}` : `Made ${showMoment(k.createdAt)}`}</span></span>
            <ConfirmButton confirm="Remove the key" busy={busy} question={`“${k.name}” can read nothing any more, at once.`} onConfirm={() => void run(async () => { set(await api.delete<AiAppsView>(`/ai-apps/${k.id}`)); setFresh(null); })}>Remove</ConfirmButton>
          </li>
        ))}</ul>}
        {full ? <p className="muted">{MOST_AI_KEYS} keys are the most. Remove one that you no longer use.</p> : (
          <form className="row end" onSubmit={add}>
            <Field label="A name for the new key" help="One key for each app, so that you can stop each of them alone.">{(p) => <input {...p} value={name} maxLength={60} required placeholder="Claude on my laptop" onChange={(e) => setName(e.target.value)} />}</Field>
            <Button type="submit" kind={data.keys.length ? "normal" : "primary"} busy={busy}>Make a key</Button>
          </form>
        )}
      </section>
      {fresh ? <Connect view={data} secret={fresh} /> : data.keys.length > 0 && <p className="help">The steps for connecting an app are shown together with a new key. A key is shown only once.</p>}
    </>
  );
}

function Connect({ view, secret }: { view: AiAppsView; secret: string }) {
  const { address, program } = view;
  const [app, setApp] = useState<AppId>(program ? "desktop" : "code");
  const at = useRef<HTMLElement>(null);
  useEffect(() => at.current?.scrollIntoView({ block: "start" }), [secret]);
  const env = { MARKETING_DESK_URL: address, MARKETING_DESK_KEY: secret };
  const claude = program && JSON.stringify({ mcpServers: { [MCP_NAME]: { command: program.command, args: [program.file], env } } }, null, 2);
  return (
    <section className="card stack connect-app" aria-labelledby="connect-app" ref={at}>
      <h2 id="connect-app">Connect the app</h2>
      <Notice kind="warn" title="This key is shown only now"><p>Whoever has it can read this business. <Copy text={secret} /></p></Notice>
      <Segments label="Which app" value={app} options={APPS} onChange={setApp} />
      {app === "desktop" && (claude ? (
        <ol className="guide">
          <li>Open the Claude app on this computer. Go to Settings, then Developer, and press <strong>Edit Config</strong>.</li>
          <li>Open the file <code>claude_desktop_config.json</code> with a text editor. If it is empty, put this in. If something is there already, add only the part <code>{MCP_NAME}</code> to its <code>mcpServers</code>.<Block name="claude_desktop_config.json" text={claude} /></li>
          <li>Save it, close the Claude app completely, and open it again.</li>
        </ol>
      ) : <p>The Claude app on your computer needs a program that starts there, and this copy of Marketing Desk runs on a server. Use Claude Code or ChatGPT, or connect the copy on your computer.</p>)}
      {app === "code" && <ol className="guide"><li>Open a terminal and run this line:<Block name="Terminal" text={`claude mcp add --transport http ${MCP_NAME} ${address} --header "Authorization: Bearer ${secret}"`} /></li><li>Start Claude Code and ask about your business.</li></ol>}
      {app === "chatgpt" && (
        <>
          <ol className="guide">
            <li>Open the ChatGPT app on this computer, or Codex. Go to Settings, then MCP servers, and press <strong>Add server</strong>.</li>
            <li>Choose <strong>Streamable HTTP</strong> and enter this address: <Copy text={address} /></li>
            <li>Add a header with the name <Copy text="Authorization" /> and this value: <Copy text={`Bearer ${secret}`} /></li>
            <li>Save it and start a new chat.</li>
          </ol>
          <details><summary>With the file config.toml instead</summary><p>Add this to the file <code>.codex/config.toml</code> in your user folder:</p><Block name="config.toml" text={`[mcp_servers.${MCP_NAME}]\nurl = ${quoted(address)}\nhttp_headers = { Authorization = ${quoted(`Bearer ${secret}`)} }`} /></details>
          <p className="help">ChatGPT in the browser cannot use this. It connects only to public addresses with another kind of sign-in.</p>
        </>
      )}
      {app === "other" && (
        <ul className="guide">
          <li>The app must understand MCP, the Model Context Protocol. Address: <Copy text={address} /></li>
          <li>Header <code>Authorization</code>: <Copy text={`Bearer ${secret}`} /></li>
          {program && <li>Or a program to start, for apps that open no address: <Copy text={program.command} /> with <Copy text={program.file} />, and the two settings <code>MARKETING_DESK_URL</code> and <code>MARKETING_DESK_KEY</code>.</li>}
        </ul>
      )}
      {program && <p className="help">Marketing Desk must be open on this computer while the other app asks. The names of buttons in other apps can change.</p>}
    </section>
  );
}

const Block = ({ text, name }: { text: string; name: string }) => <div className="code-block"><div><span>{name}</span><CopyIt text={text} /></div><pre>{text}</pre></div>;
