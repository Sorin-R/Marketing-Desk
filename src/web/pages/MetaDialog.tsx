import { type FormEvent, Fragment, useState } from "react";
import { META_DELETE, META_INBOX, META_NEEDS, META_PERMISSIONS, META_RESULTS } from "../../shared/meta.ts";
import type { MetaConnected, MetaFound, MetaPage } from "../../shared/types.ts";
import { api, errorText } from "../api.ts";
import { useApp } from "../app.tsx";
import { B, Copy, Go, Steps, useStep } from "../guide.tsx";
import { Button, Dialog, Field, Notice, useToast } from "../ui.tsx";

/** Meta wants a square PNG of at least 512 pixels. */
async function saveIcon(letter: string) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1024;
  const c = canvas.getContext("2d")!;
  c.fillStyle = "#0d6b54";
  c.fillRect(0, 0, 1024, 1024);
  c.fillStyle = "#fff";
  c.font = "600 620px system-ui, sans-serif";
  c.textAlign = "center";
  c.textBaseline = "middle";
  c.fillText(letter, 512, 552);
  const a = document.createElement("a");
  a.href = canvas.toDataURL("image/png");
  a.download = "app-icon.png";
  a.click();
}

export function MetaDialog({ network, missing, onClose }: { network: string; missing?: string[]; onClose: () => void }) {
  const { accounts, reload } = useApp();
  const toast = useToast();
  // Who connected before has the Meta app already and only needs a new key.
  const [step, setStep] = useStep("meta-guide-step", 5, missing?.length ? 3 : accounts.some((a) => a.network === "facebook" || a.network === "instagram") ? 5 : null);
  const [keys, setKeys] = useState({ appId: "", appSecret: "", token: "" });
  const [found, setFound] = useState<MetaFound | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const to = (n: number) => {
    setStep(n);
    setError(null);
  };
  const work = async (job: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await job();
    } catch (e) {
      setError(errorText(e));
    }
    setBusy(false);
  };
  const find = (e: FormEvent) => {
    e.preventDefault();
    void work(async () => {
      setFound(await api.post<MetaFound>("/meta/find", keys));
      setStep(6);
    });
  };
  const connect = (choices: { page: string; facebook: boolean; instagram: boolean }[]) =>
    void work(async () => {
      const done = await api.post<MetaConnected>("/meta/connect", { ticket: found!.ticket, choices });
      await reload();
      if (done.problems.length) throw new Error(done.problems.join(" "));
      toast(`${done.accounts.map((a) => a.label).join(" and ")} ${done.accounts.length === 1 ? "is" : "are"} connected.`);
      onClose();
    });

  return (
    <Dialog title="Connect Facebook and Instagram" onClose={onClose} wide>
      <Steps titles={["Your Page", "Meta app", "Permissions", "Publish the app", "Keys", "Choose"]} step={step} locked={found ? undefined : 6} to={to} />
      {step === 1 && (
        <>
          <p>Meta lets programs post only through a free “app” that belongs to you. You set it up once. Plan about half an hour. You can close this window at any time and go on later.</p>
          <h3>What you need first</h3>
          <ol className="guide">
            <li>A <B>Facebook Page</B> that you manage. A personal profile is not enough.</li>
            <li>For Instagram: a <B>Business or Creator account</B>. In the Instagram app, open Settings, then Account type and tools, and switch to a professional account.</li>
            <li>For Instagram: the account must be <B>linked to your Page</B>. On Facebook, open the settings of your Page, then Linked accounts, and connect Instagram.</li>
          </ol>
          <p className="help">Only Facebook? Skip the Instagram points here and in the next steps.</p>
          <div className="actions start"><Go to="https://www.facebook.com/pages/create">Create a Page</Go><Go to="https://www.facebook.com/pages/?category=your_pages">See my Pages</Go></div>
        </>
      )}
      {step === 2 && (
        <>
          <p>Sign in with the Facebook account that manages your Page. The first time, Meta asks you to register as a developer. That is free.</p>
          <div className="actions start"><Go to="https://developers.facebook.com/apps/creation/">Create the app at Meta</Go></div>
          <ol className="guide">
            <li>Enter a name, for example “Posts of my shop”, and your email address. Meta does not allow its own names, such as Facebook or Insta, in it.</li>
            <li>Under Use cases, tick <B>Manage everything on your Page</B>.</li>
            <li>For Instagram, also tick <B>Manage messaging and content on Instagram</B>.</li>
            <li>Under Business, choose <B>I don’t want to connect a business portfolio yet</B>.</li>
            <li>Go through to the end and press <B>Go to dashboard</B>.</li>
          </ol>
        </>
      )}
      {step === 3 && (
        <>
          {!!missing?.length && <Notice title={missing.length === 1 ? "Only one permission is missing" : "Some permissions are missing"}>{missing.map((p) => <Fragment key={p}><Copy text={p} /> </Fragment>)}The rest of this step is done already. {missing.every((p) => p.startsWith("instagram")) ? "Follow only points 4 to 6 below" : missing.some((p) => p.startsWith("instagram")) ? "Go through the points below" : "Follow only points 1 to 3 below"}, and add just {missing.length === 1 ? "this one" : "these"}. Then press Next. Is {missing.length === 1 ? "it" : "everything"} there already? Then just press Next: only the key has to be a new one.</Notice>}
          <p>In your Meta app, open <B>Dashboard</B> in the menu on the left.</p>
          <div className="actions start"><Go to="https://developers.facebook.com/apps/">Open my Meta apps</Go></div>
          <ol className="guide">
            <li>Press <B>Customize the Manage everything on your Page use case</B>. Press <B>Add</B> next to these two: <Copy text="pages_manage_posts" /> <Copy text="pages_read_engagement" /></li>
            <li>To see how your posts do, also add these two: <Copy text="read_insights" /> <Copy text="pages_read_user_content" /></li>
            <li>To answer comments in the Inbox, also this one: <Copy text="pages_manage_engagement" /></li>
            <li>For Instagram: go back to Dashboard and press <B>Customize the Manage messaging and content on Instagram use case</B>.</li>
            <li>In the menu on the left, choose <B>API setup with Facebook Login</B>. Do not choose the one with Instagram Login.</li>
            <li>Press <B>Add all required permissions</B>, the one for content. For the results, add this one too: <Copy text="instagram_manage_insights" /> To delete posts from here, also this one: <Copy text="instagram_manage_contents" /> To read and answer comments in the Inbox, also this one: <Copy text="instagram_manage_comments" /></li>
          </ol>
        </>
      )}
      {step === 4 && (
        <>
          <Notice kind="warn" title="Do not skip this step">As long as the app is not published, posts that it makes can be seen only by you, not by your customers.</Notice>
          <div className="actions start"><Go to="https://developers.facebook.com/apps/">Open my Meta apps</Go></div>
          <ol className="guide">
            <li>In your Meta app, open <B>App settings</B>, then <B>Basic</B>.</li>
            <li>Add an <B>app icon</B>. <button type="button" className="link" onClick={() => void saveIcon("M")}>Save a simple one</button>, or use your logo as a square picture of 512 to 1024 pixels.</li>
            <li><B>Privacy policy URL:</B> the address of the privacy page on your website.</li>
            <li><B>User data deletion:</B> choose the address with instructions. The same page works if it says how people can ask you to delete their data.</li>
            <li>Choose a <B>category</B> and press <B>Save changes</B>.</li>
            <li>In the menu on the left, open <B>Publish</B>, then press <B>Publish</B> at the bottom right.</li>
          </ol>
          <p className="help">If you do business in the European Union, Meta may also ask for the contact of a data protection officer. An App Review by Meta is needed only for Pages that are not yours.</p>
        </>
      )}
      {step === 5 && (
        <form onSubmit={find}>
          {!!missing?.length && <Notice title="The new key replaces the old one">So it needs all the permissions below again, not only the missing {missing.length === 1 ? "one" : "ones"}.</Notice>}
          <ol className="guide">
            <li>In your Meta app, open <B>App settings</B>, then <B>Basic</B>. Copy the <B>App ID</B> and the <B>App secret</B>. Press Show to see the secret.</li>
            <li>Open the <B>Graph API Explorer</B>. Under <B>Meta App</B>, choose your app. Under <B>User or Page</B>, choose the user token.</li>
            <li>Add these permissions. Leave out those that start with instagram if you do not need it. <span className="copies">{META_PERMISSIONS.map((p) => <Copy key={p} text={p} />)}</span></li>
            <li>To see how your posts do, also add these: <span className="copies">{META_RESULTS.map((p) => <Copy key={p} text={p} />)}</span></li>
            <li>To delete Instagram posts from this app, also add this one: <span className="copies">{META_DELETE.map((p) => <Copy key={p} text={p} />)}</span></li>
            <li>To read and answer comments in the Inbox, also add these: <span className="copies">{META_INBOX.map((p) => <Copy key={p} text={p} />)}</span></li>
            <li>Press <B>Generate Access Token</B>. Facebook asks which Pages and Instagram accounts the app may use: tick yours. Then copy the long access token.</li>
          </ol>
          <div className="actions start"><Go to="https://developers.facebook.com/apps/">Open my Meta apps</Go><Go to="https://developers.facebook.com/tools/explorer/">Open the Graph API Explorer</Go></div>
          <Field label="App ID">{(p) => <input {...p} required inputMode="numeric" autoComplete="off" spellCheck={false} value={keys.appId} onChange={(e) => setKeys({ ...keys, appId: e.target.value })} />}</Field>
          <Field label="App secret">{(p) => <input {...p} required type="password" autoComplete="new-password" value={keys.appSecret} onChange={(e) => setKeys({ ...keys, appSecret: e.target.value })} />}</Field>
          <Field label="Access token" help="It works for an hour or two. The app uses it once to get a lasting key.">{(p) => <input {...p} required type="password" autoComplete="new-password" value={keys.token} onChange={(e) => setKeys({ ...keys, token: e.target.value })} />}</Field>
          {error && <Notice kind="bad" title="It did not work">{error}</Notice>}
          <p className="help">These three go only to Meta and are not saved. The app keeps one key for each Page, encrypted.</p>
          <div className="actions"><Button onClick={() => to(4)}>Back</Button><Button kind="primary" type="submit" busy={busy}>{busy ? "Asking Meta" : "Find my Pages"}</Button></div>
        </form>
      )}
      {step === 6 && found && <Choose found={found} network={network} busy={busy} error={error} onBack={() => to(5)} onConnect={connect} />}
      {step < 5 && <div className="actions">{step > 1 && <Button onClick={() => to(step - 1)}>Back</Button>}<Button kind="primary" onClick={() => to(missing?.length && step === 3 ? 5 : step + 1)}>Next</Button></div>}
    </Dialog>
  );
}

function Choose({ found, network, busy, error, onBack, onConnect }: { found: MetaFound; network: string; busy: boolean; error: string | null; onBack: () => void; onConnect: (choices: { page: string; facebook: boolean; instagram: boolean }[]) => void }) {
  const lacks = (n: keyof typeof META_NEEDS) => META_NEEDS[n].filter((p) => found.missing.includes(p));
  const can = { facebook: !lacks("facebook").length, instagram: !lacks("instagram").length };
  const noResults = META_RESULTS.filter((p) => found.missing.includes(p) && (can.instagram || !p.startsWith("instagram")));
  const noInbox = META_INBOX.filter((p) => found.missing.includes(p) && (p.startsWith("instagram") ? can.instagram : can.facebook));
  const noDelete = can.instagram && META_DELETE.some((p) => found.missing.includes(p));
  // With a single Page there is nothing to think about. With more, only what is connected already is ticked, to renew its key.
  const start = (p: MetaPage, n: "facebook" | "instagram") => can[n] && p.canPost && (n === "facebook" || !!p.instagram) && (found.pages.filter((x) => x.canPost).length === 1 || p.connected.includes(n));
  const [ticks, setTicks] = useState<Record<string, boolean>>(() => Object.fromEntries(found.pages.flatMap((p) => [[`${p.id} facebook`, start(p, "facebook")], [`${p.id} instagram`, start(p, "instagram")]])));
  const chosen = found.pages.map((p) => ({ page: p.id, facebook: !!ticks[`${p.id} facebook`], instagram: !!ticks[`${p.id} instagram`] })).filter((c) => c.facebook || c.instagram);
  const box = (p: MetaPage, n: "facebook" | "instagram", label: string) => (
    <label className="choice"><input type="checkbox" disabled={!can[n] || !p.canPost} checked={!!ticks[`${p.id} ${n}`]} onChange={(e) => setTicks({ ...ticks, [`${p.id} ${n}`]: e.target.checked })} /> <span>{label}{p.connected.includes(n) && <span className="muted"> connected already, gets a new key</span>}</span></label>
  );
  return (
    <>
      <p>Choose where this app may post. It still publishes nothing without your approval.</p>
      {(["facebook", "instagram"] as const).map((n) => lacks(n).length > 0 && <Notice key={n} kind={n === network ? "bad" : "warn"} title={`${n === "facebook" ? "Facebook" : "Instagram"} is not possible with this key`}>These permissions are missing: {lacks(n).join(", ")}. Add them in the Graph API Explorer, generate a new token and go back one step.</Notice>)}
      {noResults.length > 0 && <Notice title="Posting works, but the results will have gaps">Without {noResults.join(" and ")}, the Metrics page cannot show everything, such as how often a post was seen. You can go on now and add {noResults.length === 1 ? "it" : "them"} later.</Notice>}
      {noDelete && <Notice title="Posting works, but you cannot delete Instagram posts from here">For that, the key needs {META_DELETE.join(" and ")}. You can go on now and add it later.</Notice>}
      {noInbox.length > 0 && <Notice title="Posting works, but the Inbox will have gaps">To read and answer all comments there, the key also needs {noInbox.join(" and ")}. You can go on now and add {noInbox.length === 1 ? "it" : "them"} later.</Notice>}
      <ul className="list">
        {found.pages.map((p) => (
          <li key={p.id} className="page-choice">
            <strong>{p.name}</strong>
            {!p.canPost && <p className="help">Your role on this Page does not allow posting.</p>}
            {box(p, "facebook", "Facebook Page")}
            {p.instagram ? box(p, "instagram", `Instagram ${p.instagram.name}`) : can.instagram && <p className="help">No Instagram account is linked to this Page. See step 1.</p>}
          </li>
        ))}
      </ul>
      {error && <Notice kind="bad" title="Not everything worked">{error}</Notice>}
      <div className="actions"><Button onClick={onBack}>Back</Button><Button kind="primary" busy={busy} disabled={!chosen.length} onClick={() => onConnect(chosen)}>{busy ? "Connecting" : "Connect"}</Button></div>
    </>
  );
}
