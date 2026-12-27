import { type FormEvent, Fragment, useState } from "react";
import { THREADS_DELETE, THREADS_POST, THREADS_READ, THREADS_REPLY, THREADS_RESULTS } from "../../shared/meta.ts";
import type { Account } from "../../shared/types.ts";
import { api, errorText } from "../api.ts";
import { useApp } from "../app.tsx";
import { B, Copy, Go, Steps, useStep } from "../guide.tsx";
import { Button, Dialog, Field, Notice, useToast } from "../ui.tsx";

const MyApps = () => <Go to="https://developers.facebook.com/apps/">Open my Meta apps</Go>;

export function ThreadsDialog({ missing, onClose }: { missing?: string[]; onClose: () => void }) {
  const { accounts, reload } = useApp();
  const toast = useToast();
  // Who connected before has the Meta app already and only needs a new key.
  const [lacking] = useState(() => (missing?.length ? missing : [...new Set(accounts.filter((a) => a.network === "threads").flatMap((a) => a.note?.match(/\bthreads_[a-z_]+\b/g) ?? []))]));
  const [step, setStep] = useStep("threads-guide-step", 5, lacking.length ? 3 : accounts.some((a) => a.network === "threads") ? 5 : null);
  // The quick generator at Meta always hands out the same permissions, and deleting is not one of them.
  const [full, setFull] = useState(lacking.includes(THREADS_DELETE));
  const [keys, setKeys] = useState({ token: "", secret: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const page = accounts.find((a) => a.network === "facebook") ?? accounts.find((a) => a.network === "instagram");
  const to = (n: number) => {
    setStep(n);
    setError(null);
  };
  const connect = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const account = await api.post<Account>("/accounts", { network: "threads", fields: keys });
      await reload();
      toast(`${account.label} is connected.`);
      onClose();
    } catch (x) {
      setError(errorText(x));
      setBusy(false);
    }
  };

  return (
    <Dialog title="Connect Threads" onClose={onClose} wide>
      <Steps titles={["Before you start", "Meta app", "Permissions", "Invite yourself", "Key"]} step={step} to={to} />
      {step === 1 && (
        <>
          <p>Threads belongs to Meta, which lets programs post only through a free “app” of your own. You set it up once. Plan about 15 minutes. You can close this window at any time and go on later.</p>
          <h3>What you need first</h3>
          <ol className="guide">
            <li>Your <B>Threads profile</B>. It should be public. With a private one, Meta asks you to make a new key every 90 days.</li>
            <li>A <B>Facebook account</B> to sign in at Meta. The one that manages your Page is fine.</li>
            <li>For posts with pictures: your <B>Facebook Page</B>, connected to this app. {page ? <>Yours is connected already: {page.label}.</> : <>It is not connected yet. You can do that later. Until then, Threads gets posts with text only.</>}</li>
          </ol>
          <p className="help">Why the Page? Threads takes pictures only from a web address, and a computer at home has none. So the app puts the picture on your Page first, where nobody sees it, and Threads fetches it from there.</p>
        </>
      )}
      {step === 2 && (
        <>
          <p>Make a new app for Threads, also if you already have one for Facebook and Instagram. That one then stays as it is.</p>
          <div className="actions start"><Go to="https://developers.facebook.com/apps/creation/">Create the app at Meta</Go></div>
          <ol className="guide">
            <li>Enter a name, for example “Short posts of my shop”, and your email address. Meta does not allow its own names, such as Facebook or Insta, in it.</li>
            <li>Under Use cases, tick <B>Access the Threads API</B>.</li>
            <li>Under Business, choose <B>I don’t want to connect a business portfolio yet</B>.</li>
            <li>Go through to the end and press <B>Create app</B>.</li>
          </ol>
          <p className="help">You do not have to publish this app at Meta, because it posts only to your own profile.</p>
        </>
      )}
      {step === 3 && (
        <>
          {lacking.length > 0 && <Notice title={lacking.length === 1 ? "Only one permission is missing" : "Some permissions are missing"}>{lacking.map((p) => <Fragment key={p}><Copy text={p} /> </Fragment>)}The rest of this step is done already. Add just {lacking.length === 1 ? "this one" : "these"}, then press Next. Is {lacking.length === 1 ? "it" : "everything"} there already? Then just press Next: only the key has to be a new one.</Notice>}
          <div className="actions start"><MyApps /></div>
          <ol className="guide">
            <li>Open your Threads app. In the menu on the left, choose <B>Use cases</B>.</li>
            <li>Next to Access the Threads API, press <B>Customize</B>.</li>
            <li>Press <B>Add</B> next to this one, so that the app can post: <Copy text={THREADS_POST} /></li>
            <li>To see how your posts do, also add: <Copy text={THREADS_RESULTS} /></li>
            <li>To delete posts from here, also add: <Copy text={THREADS_DELETE} /></li>
            <li>To read and answer comments in the Inbox, also add: <Copy text={THREADS_READ} /> <Copy text={THREADS_REPLY} /></li>
          </ol>
        </>
      )}
      {step === 4 && (
        <>
          <p>Meta lets the app post only to profiles that agreed to it. So you invite your own profile, and accept.</p>
          <div className="actions start"><MyApps /><Go to="https://www.threads.com/settings/account">Open my Threads settings</Go></div>
          <ol className="guide">
            <li>In the same place as before, Use cases, then Customize, choose <B>Settings</B> on the left.</li>
            <li>At the bottom, under User Token Generator, press <B>Add or Remove Threads Testers</B>.</li>
            <li>Press <B>Add People</B>, choose <B>Threads Tester</B>, type the name of your Threads profile, choose it and press <B>Add</B>.</li>
            <li>Now open Threads with that profile. Go to <B>Settings</B>, <B>Account</B>, <B>Website permissions</B>, then <B>Invites</B>, and press <B>Accept</B>.</li>
          </ol>
          <p className="help">No invitation there? Check that you are signed in with the right profile, and wait a few minutes.</p>
        </>
      )}
      {step === 5 && (
        <form onSubmit={(e) => void connect(e)}>
          {lacking.length > 0 && <Notice title="The new key replaces the old one">A key keeps the permissions it was made with, so copy a new one. When Threads asks what the app may do, leave everything switched on.</Notice>}
          {full && (
            <>
              <p>This way takes a little longer, but the key can also delete posts.</p>
              <ol className="guide">
                <li>In your browser, sign in to <B>Threads</B> with the profile you want to post to.</li>
                <li>Open the Explorer at Meta. Next to GET, change graph.facebook.com to <B>threads.net</B>.</li>
                <li>On the right, under Meta App, choose your <B>Threads app</B>.</li>
                <li>Press <B>Generate Threads Access Token</B>. Leave everything switched on and press <B>Continue</B>.</li>
                <li>The token is now in the field above. Press the small sign at its left. The list there must contain <B>{THREADS_DELETE}</B>. Then copy the token.</li>
                <li>This token works for one hour. So that the app can get a lasting one, open your Meta app, <B>Use cases</B>, <B>Customize</B>, <B>Settings</B>, and copy the <B>Threads app secret</B> too.</li>
              </ol>
              <div className="actions start"><Go to="https://developers.facebook.com/tools/explorer/">Open the Explorer</Go><MyApps /><Go to="https://www.threads.com/">Open Threads</Go></div>
            </>
          )}
          {!full && <ol className="guide">
            <li>In your browser, sign in to <B>Threads</B> with the profile you want to post to.</li>
            <li>In your Meta app, go to <B>Use cases</B>, <B>Customize</B>, <B>Settings</B>.</li>
            <li>At the bottom, under User Token Generator, press <B>Generate Access Token</B> next to your profile.</li>
            <li>Threads shows what the app may do. Leave everything switched on and press <B>Continue</B>.</li>
            <li>Tick that you understand, and copy the long token.</li>
          </ol>}
          {!full && <div className="actions start"><MyApps /><Go to="https://www.threads.com/">Open Threads</Go></div>}
          <p className="help">{full ? "You do not need to delete posts from here?" : "A key made this way cannot delete posts, because Meta leaves that permission out."} <button type="button" className="link" onClick={() => { setFull(!full); setError(null); }}>{full ? "Use the quick way" : "Make a key that can delete posts too"}</button></p>
          <Field label="Access token">{(p) => <input {...p} required type="password" autoComplete="new-password" value={keys.token} onChange={(e) => setKeys({ ...keys, token: e.target.value })} />}</Field>
          <Field label={full ? "Threads app secret" : "Threads app secret (optional)"} help={full ? "Not the App secret. A Meta app has both, and they are different." : "Needed only if the access token works for just an hour. The app then tells you. You find the secret on the same page as the token, as Threads app secret."}>{(p) => <input {...p} required={full} type="password" autoComplete="new-password" value={keys.secret} onChange={(e) => setKeys({ ...keys, secret: e.target.value })} />}</Field>
          {error && <Notice kind="bad" title="It did not work">{error}</Notice>}
          <p className="help">Both go only to Meta. The secret is used once and not saved. The key is saved encrypted. It lasts 60 days, and the app renews it by itself, as long as you open the app at least once a month.</p>
          <div className="actions"><Button onClick={() => to(4)}>Back</Button><Button kind="primary" type="submit" busy={busy}>{busy ? "Asking Threads" : "Check and connect"}</Button></div>
        </form>
      )}
      {step < 5 && <div className="actions">{step > 1 && <Button onClick={() => to(step - 1)}>Back</Button>}<Button kind="primary" onClick={() => to(lacking.length && step === 3 ? 5 : step + 1)}>Next</Button></div>}
    </Dialog>
  );
}
