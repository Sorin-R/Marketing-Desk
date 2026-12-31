import { type FormEvent, Fragment, useState } from "react";
import type { Account, ConnectorInfo } from "../../shared/types.ts";
import { arrange, type Network } from "../../shared/networks.ts";
import { api } from "../api.ts";
import { useApp } from "../app.tsx";
import { Fields, firstValues, type Values } from "../fields.tsx";
import { beside, NetworkFinder, parts, useSearchInAddress, WAYS } from "../networks.tsx";
import { hasUsual, UsualDialog } from "../options.tsx";
import { go, Link } from "../router.tsx";
import { MetaDialog } from "./MetaDialog.tsx";
import { LinkedInDialog } from "./LinkedInDialog.tsx";
import { SignInDialog } from "./SignInDialog.tsx";
import { ThreadsDialog } from "./ThreadsDialog.tsx";
import { Title } from "../title.tsx";
import { Badge, Button, ConfirmButton, Dialog, Notice, useAction, useToast } from "../ui.tsx";

export function Channels() {
  const { accounts, connectors, networks, networkById, settings, reload } = useApp();
  const [connecting, setConnecting] = useState<ConnectorInfo | null>(null);
  const [usual, setUsual] = useState<Account | null>(null);
  const [search, change] = useSearchInAddress("/channels");
  const by = search.sort;
  const [busy, run] = useAction();
  const toast = useToast();
  const automatic = new Set(connectors.map((c) => c.network));
  const connected = new Set(accounts.map((a) => a.network));
  /** The labels beside a network. The filter "How you post" finds the same. */
  const waysOf = (n: Network): (keyof typeof WAYS)[] => {
    if (n.restricted && !settings.allowRestricted) return ["off"];
    if (automatic.has(n.id)) return connected.has(n.id) ? ["connected", "automatic"] : ["automatic"];
    return [...(n.compose && !n.notPosts ? ["hand" as const] : []), ...(n.grade !== "D" ? ["later" as const] : [])];
  };
  const rows = (list: Network[], divided: boolean) => (
    <ul className="networks">{list.map((n) => <NetworkRow key={n.id} n={n} note={beside(n, by, divided)} ways={waysOf(n)} connect={() => setConnecting(connectors.find((c) => c.network === n.id)!)} />)}</ul>
  );
  const check = (a: Account) =>
    run(async () => {
      const next = await api.post<Account>(`/accounts/${a.id}/check`);
      await reload();
      toast(next.status === "ok" ? `${next.label} works.` : (next.lastError ?? "It does not work."), next.status !== "ok");
    });
  return (
    <>
      <Title help="how">Channels</Title>
      <section aria-labelledby="mine">
        <h2 id="mine">Connected</h2>
        {!accounts.length && <p className="muted">Nothing is connected yet. Start with one from the list below.</p>}
        <ul className="list">
          {accounts.map((a) => (
            <li key={a.id} className="row">
              <strong>{networkById.get(a.network)?.name}</strong><span className="grow">{a.label}</span>
              {a.status === "error" ? <Badge tone="bad">Not working</Badge> : <Badge tone="good">Ready</Badge>}
              <span className="row">
                {automatic.has(a.network) && <Button kind={a.status === "error" ? "primary" : "normal"} onClick={() => setConnecting(connectors.find((c) => c.network === a.network)!)}>Connect again</Button>}
                {hasUsual(a.network) && <Button onClick={() => setUsual(a)} aria-label={`Usual settings of ${networkById.get(a.network)?.name}, ${a.label}`}>Usual settings</Button>}
                <Button busy={busy} onClick={() => void check(a)}>Check</Button>
                <ConfirmButton busy={busy} question={`Disconnect ${a.label}? The saved login details, the history of its followers and its comments in the Inbox are deleted. Posts already online stay online. If you only have a new key, press Connect again instead.`} confirm="Disconnect" onConfirm={() => void run(async () => { await api.delete(`/accounts/${a.id}`); await reload(); })}>Disconnect</ConfirmButton>
              </span>
              {a.lastError && <p className="bad-text full">{a.lastError}</p>}
              {a.note && <p className="help full">{a.note}</p>}
              {a.limits.noMedia && <p className="help full">Text works. {a.limits.noMedia[0]!.toUpperCase()}{a.limits.noMedia.slice(1)}</p>}
            </li>
          ))}
        </ul>
      </section>
      <section aria-labelledby="auto">
        <h2 id="auto">Post automatically</h2>
        <div className="cards">
          {connectors.map((c) => (
            <article key={c.network} className="card connector"><h3>{c.name}</h3><p>{c.description}</p><Button onClick={() => setConnecting(c)} aria-label={`Connect ${c.name}`}>Connect</Button></article>
          ))}
        </div>
      </section>
      <section aria-labelledby="all">
        <h2 id="all">All networks</h2>
        <p>The app knows {networks.length} networks. The labels show how a post gets there:</p>
        <dl className="labels">
          <div><dt><Badge tone="good">Automatic</Badge></dt><dd>The app publishes there by itself once you approve a post. Press Connect first to add your account.</dd></div>
          <div><dt><Badge tone="info">By hand</Badge></dt><dd>The app prepares the post and opens the network, and you press Publish there. There is nothing to connect.</dd></div>
          <div><dt><Badge tone="plain">Automatic later</Badge></dt><dd>The app cannot publish there by itself yet, but this is planned. If the network also says “By hand”, you can already post that way.</dd></div>
          {!settings.allowRestricted && <div><dt><Badge tone="plain">Off in Settings</Badge></dt><dd>Sanctions rules may apply to this network. Check that your business may use it, then allow it under <Link to="/settings">Settings</Link>.</dd></div>}
        </dl>
        <NetworkFinder networks={networks} search={search} change={change} ways={waysOf}>{(found, open) => arrange(found, by).map((g, i) => (
          <details key={by + g.title} open={open || i === 0}>
            <summary>{g.title} <span className="muted">({g.list.length})</span></summary>
            {parts(g.list, by)?.map((p) => <Fragment key={p.title}><h3 className="part">{p.title}</h3>{rows(p.list, true)}</Fragment>) ?? rows(g.list, false)}
          </details>
        ))}</NetworkFinder>
      </section>
      {usual && <UsualDialog account={usual} name={networkById.get(usual.network)?.name ?? usual.network} onClose={() => setUsual(null)} />}
      {connecting && <Connect connector={connecting} onDone={() => go("/channels")} onClose={() => setConnecting(null)} />}
    </>
  );
}

const TONES = { automatic: "good", hand: "info", later: "plain", off: "plain" } as const;

function NetworkRow({ n, note, ways, connect }: { n: Network; note: string; ways: (keyof typeof WAYS)[]; connect: () => void }) {
  return (
    <li className="row">
      <span className="grow">{n.name} <span className="muted">{note}</span></span>
      {ways.map((w) => w !== "connected" && <Badge key={w} tone={TONES[w]}>{WAYS[w]}</Badge>)}
      {ways.includes("automatic") && <Button kind="quiet" onClick={connect} aria-label={`Connect ${n.name}`}>Connect</Button>}
    </li>
  );
}

/** missing: permissions that the saved key lacks. The guide then starts where they are added. */
export function Connect({ connector, missing, onDone, onClose }: { connector: ConnectorInfo; missing?: string[]; onDone?: () => void; onClose: () => void }) {
  if (connector.wizard === "threads") return <ThreadsDialog missing={missing} onClose={onClose} />;
  if (connector.wizard === "signin") return <SignInDialog connector={connector} onClose={onClose} />;
  if (connector.wizard === "linkedin") return <LinkedInDialog network={connector.network} onClose={onClose} />;
  return connector.wizard === "meta" ? <MetaDialog network={connector.network} missing={missing} onClose={onClose} /> : <ConnectDialog connector={connector} onDone={onDone} onClose={onClose} />;
}

function ConnectDialog({ connector: c, onDone, onClose }: { connector: ConnectorInfo; onDone?: () => void; onClose: () => void }) {
  const { reload } = useApp();
  const [values, setValues] = useState<Values>(() => firstValues(c.fields));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const toast = useToast();
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const account = await api.post<Account>("/accounts", { network: c.network, fields: values });
      await reload();
      toast(`${account.label} is connected.`);
      onClose();
      onDone?.();
    } catch (x) {
      setError(x instanceof Error ? x.message : "It did not work.");
      setBusy(false);
    }
  };
  return (
    <Dialog title={`Connect ${c.name}`} onClose={onClose} wide>
      <ol className="guide">{c.guide.map((g) => <li key={g}>{g}</li>)}</ol>
      <form onSubmit={(e) => void submit(e)}>
        <Fields fields={c.fields} values={values} set={setValues} />
        {error && <Notice kind="bad" title="It did not work">{error}</Notice>}
        <p className="help">Your login details are stored encrypted in this app and are sent only to {c.name}.</p>
        <div className="actions"><Button onClick={onClose}>Cancel</Button><Button kind="primary" type="submit" busy={busy}>{busy ? "Checking" : "Check and connect"}</Button></div>
      </form>
    </Dialog>
  );
}
