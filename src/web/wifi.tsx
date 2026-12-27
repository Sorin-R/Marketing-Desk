import { useEffect } from "react";
import type { WifiView } from "../shared/types.ts";
import { api } from "./api.ts";
import { useApp } from "./app.tsx";
import { showMoment } from "./format.ts";
import { Copy } from "./guide.tsx";
import { Badge, Button, ConfirmButton, Loading, Notice, useAction, useLoad, useToast } from "./ui.tsx";

const HERE = ["localhost", "127.0.0.1"].includes(location.hostname);

/** On the computer: lets the other devices in the Wi-Fi open the app. */
export function WifiSettings() {
  const { state } = useApp();
  const { data: w, error, reload, set } = useLoad(() => api.get<WifiView>("/wifi"), []);
  const [busy, run] = useAction();
  const toast = useToast();
  const on = !!w?.on;
  useEffect(() => {
    if (!on) return;
    const timer = setInterval(() => void reload(), 5_000);
    return () => clearInterval(timer);
  }, [on, reload]);
  if (!w) return <Loading error={error} />;
  const turn = (to: boolean) => void run(async () => {
    set(await api.put<WifiView>("/wifi", { on: to }));
    toast(to ? "Other devices in your Wi-Fi can open the app now." : "Only this computer can open the app now.");
  });
  return (
    <section className="card" aria-labelledby="wifi">
      <h2 id="wifi">Your Wi-Fi {w.on && <Badge tone={w.problem ? "warn" : "good"}>{w.problem ? "Not ready" : "On"}</Badge>}</h2>
      <p>Open Marketing Desk on another computer, a tablet or a phone in the same Wi-Fi, while it runs on this computer.</p>
      {!w.on ? (
        <>
          <Notice kind="warn" title="Only in a network that you trust">The connection inside your Wi-Fi is not encrypted. Use this at home or in your office, never in a café or a hotel. Everybody still needs your name and password to sign in.</Notice>
          <div className="actions start"><Button kind="primary" busy={busy} onClick={() => turn(true)}>Let other devices open the app</Button></div>
          <p className="help">Windows may ask whether Node.js may use your network. Tick only <strong>private networks</strong>, then press Allow.</p>
        </>
      ) : (
        <>
          {w.problem ? <Notice kind="warn" title="Other devices cannot open the app yet">{w.problem}</Notice> : (
            <>
              <h3>On the other device</h3>
              <ol className="guide">
                <li>Connect it to the same Wi-Fi as this computer.</li>
                <li>Type this address into its browser, with <code>http://</code> in front:{w.addresses.map((a) => <span key={a} className="wifi-address"><Copy text={a} /></span>)}</li>
                <li>Sign in as <strong>{state.user}</strong>, with the same password as here.</li>
              </ol>
              <p className="muted">{w.seen ? `Another device last reached the app ${showMoment(w.seen)}.` : "No other device has reached the app yet."}</p>
            </>
          )}
          <details><summary>It does not open on the other device</summary>
            <ul>
              <li><strong>Windows Firewall:</strong> on this computer, press Start and type <em>Allow an app through Windows Firewall</em>. Press Change settings, find <strong>Node.js</strong> in the list, and tick <strong>Private</strong>, not Public.</li>
              <li><strong>Kind of network:</strong> in Windows, open Settings, Network and Internet, and the properties of your Wi-Fi. It must be a <strong>private</strong> network.</li>
              <li><strong>Guest Wi-Fi:</strong> many routers keep guests apart. Use the normal Wi-Fi on both devices.</li>
              <li><strong>This computer:</strong> it must be awake, with Marketing Desk running. Your router may give it a new address some day, and this page always shows the current one.</li>
            </ul>
          </details>
          <details><summary>What works only on this computer</summary>
            <p>Browsers allow some things only on the computer where the app runs: making videos, recording your voice, the photo and video editor, and connecting channels that send you back from their own page. Everything else works on both.</p>
          </details>
          <div className="actions start">
            {HERE ? <Button busy={busy} onClick={() => turn(false)}>Switch off</Button>
              : <ConfirmButton kind="normal" busy={busy} question="Switch it off? This device can then no longer open the app. You can switch it on again only on the computer where the app runs." confirm="Switch off" onConfirm={() => turn(false)}>Switch off</ConfirmButton>}
          </div>
        </>
      )}
    </section>
  );
}
