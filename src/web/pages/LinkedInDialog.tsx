import { type FormEvent, useState } from "react";
import { LINKEDIN_KEY_DAYS, LINKEDIN_PAGE_SCOPES, LINKEDIN_SCOPES } from "../../shared/linkedin.ts";
import type { Account } from "../../shared/types.ts";
import { api, errorText } from "../api.ts";
import { useApp } from "../app.tsx";
import { B, Go, Steps, useStep } from "../guide.tsx";
import { Button, Dialog, Field, Notice, useToast } from "../ui.tsx";

const MyApps = () => <Go to="https://www.linkedin.com/developers/apps">Open my LinkedIn apps</Go>;
const LAST = 4;

/** One guide for both: a personal profile, and a company page, which LinkedIn opens only to apps that it has checked. */
export function LinkedInDialog({ network, onClose }: { network: string; onClose: () => void }) {
  const company = network === "linkedin-page";
  const { accounts, reload } = useApp();
  const toast = useToast();
  const mine = accounts.filter((a) => a.network === network);
  // Who connected before has the app already and only needs a new key.
  const [step, setStep] = useStep(`${network}-guide-step`, LAST, mine.length ? LAST : null);
  const [fields, setFields] = useState({ token: "", page: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const to = (n: number) => {
    setStep(n);
    setError(null);
  };
  const connect = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const account = await api.post<Account>("/accounts", { network, fields: company ? fields : { token: fields.token } });
      await reload();
      toast(`${account.label} is connected.`);
      onClose();
    } catch (x) {
      setError(errorText(x));
      setBusy(false);
    }
  };

  return (
    <Dialog title={company ? "Connect a LinkedIn company page" : "Connect your LinkedIn profile"} onClose={onClose} wide>
      <Steps titles={["Before you start", "LinkedIn app", company ? "Ask for access" : "Products", "Key"]} step={step} to={to} />
      {step === 1 && (company ? (
        <>
          <p>For company pages, LinkedIn first checks who is asking. You fill in a form, and LinkedIn decides. By its own words, that can take up to 30 working days, and nobody can promise a yes.</p>
          <h3>What LinkedIn asks for</h3>
          <ol className="guide">
            <li>A <B>registered organisation</B>, with its legal name and address. LinkedIn takes no private persons here.</li>
            <li>A <B>website</B> of the organisation with a <B>privacy policy</B>.</li>
            <li>An <B>email address at the organisation</B>. LinkedIn refuses private ones, and sends a message there to check it.</li>
            <li>Your <B>LinkedIn company page</B>, with you as its super admin.</li>
          </ol>
          <p className="help">Your personal profile needs none of this. It has a guide of its own: LinkedIn (personal profile) in the list of networks. Until LinkedIn says yes, you can post to the page by hand.</p>
        </>
      ) : (
        <>
          <p>LinkedIn lets programs post only through a free “app” of your own. You set it up once. Nobody at LinkedIn has to check it. Plan about 15 minutes. You can close this window at any time and go on later.</p>
          <h3>What you need first</h3>
          <ol className="guide">
            <li>Your <B>LinkedIn profile</B>.</li>
            <li>A <B>LinkedIn company page</B> that you manage. LinkedIn wants every app to belong to one, although you post as yourself. If you have none, you can create one while you make the app.</li>
            <li>The address of a <B>privacy policy</B>, for example the one on your website, and a <B>square picture</B>, for example your logo. LinkedIn asks for both.</li>
          </ol>
          <h3>What works</h3>
          <p>You can post text, up to 20 pictures, or a video, and change and delete your posts from here. LinkedIn does not tell programs how a personal post did, so you type those numbers in yourself on the Posts page.</p>
        </>
      ))}
      {step === 2 && (
        <>
          {company && <Notice title="Use an app of its own">LinkedIn gives access to company pages only to an app that has nothing else. So make a new one, also if you already have an app for your profile.</Notice>}
          <div className="actions start"><Go to="https://www.linkedin.com/developers/apps/new">Create the app at LinkedIn</Go></div>
          <ol className="guide">
            <li>Enter a name, for example “Posts of my shop”. Leave LinkedIn and Microsoft{company ? ", and also “Linked” or “In” alone," : ""} out of it.</li>
            <li>In the box LinkedIn Page, enter the name or address of your <B>company page</B>.</li>
            <li>Enter the address of your privacy policy, upload the picture, and press <B>Create app</B>.</li>
            <li>Now confirm that the page is yours. In your app, open <B>Settings</B>, press <B>Verify</B>, then <B>Generate URL</B> and <B>Copy URL</B>.</li>
            <li>Open that address in your browser and approve it. If somebody else is the super admin of the page, send it to them.</li>
          </ol>
          <p className="help">An app stays with its page for good, so choose the right one.</p>
        </>
      )}
      {step === 3 && (company ? (
        <>
          <div className="actions start"><MyApps /></div>
          <ol className="guide">
            <li>Open your new app and go to <B>Products</B>.</li>
            <li>Find <B>Community Management API</B> and request access. Do not add any other product to this app.</li>
            <li>LinkedIn then shows a form with questions. Fill it in within <B>21 days</B>. If you are asked what you need it for, you could write that you publish posts to your own company page, and read their results, with a program that runs on your own computer.</li>
            <li>Watch the inbox of your business address. If LinkedIn asks for more there, answer within 21 days too. Come back here when it says yes.</li>
          </ol>
          <p className="help">LinkedIn first gives a trial access with a small number of requests a day, for up to 12 months. After that it wants to see the app at work before it gives the full access.</p>
        </>
      ) : (
        <>
          <p>Two things have to be switched on in your app. Both are free, and nobody has to check them.</p>
          <div className="actions start"><MyApps /></div>
          <ol className="guide">
            <li>Open your app and go to <B>Products</B>.</li>
            <li>Next to <B>Share on LinkedIn</B>, request access. This lets the app post.</li>
            <li>Next to <B>Sign In with LinkedIn using OpenID Connect</B>, request access too. This tells the app whose profile it is.</li>
          </ol>
          <p className="help">Something is missing in the next step? Then load that page again after a few minutes.</p>
        </>
      ))}
      {step === LAST && (
        <form onSubmit={(e) => void connect(e)}>
          <div className="actions start"><Go to="https://www.linkedin.com/developers/tools/oauth/token-generator">Make a key at LinkedIn</Go></div>
          <ol className="guide">
            <li>In your browser, sign in to LinkedIn with {company ? <>the profile that is an <B>admin of the page</B></> : <>the <B>profile</B> you want to post to</>}.</li>
            <li>Choose your app. If LinkedIn asks for the OAuth flow, take <B>3-legged</B>.</li>
            <li>Tick {(company ? LINKEDIN_PAGE_SCOPES : LINKEDIN_SCOPES).map((s, i, all) => <span key={s}>{i > 0 && (i === all.length - 1 ? " and " : ", ")}<B>{s}</B></span>)}.</li>
            <li>Continue, and allow it. Then press <B>Copy token</B>.</li>
          </ol>
          <Field label="Access token">{(p) => <input {...p} required type="password" autoComplete="new-password" value={fields.token} onChange={(e) => setFields({ ...fields, token: e.target.value })} />}</Field>
          {company && <Field label="Name of the page (optional)" help="Only if you manage several company pages.">{(p) => <input {...p} type="text" autoComplete="off" value={fields.page} onChange={(e) => setFields({ ...fields, page: e.target.value })} />}</Field>}
          {error && <Notice kind="bad" title="It did not work">{error}</Notice>}
          <p className="help">The key goes only to LinkedIn and is saved encrypted. LinkedIn ends every key after {LINKEDIN_KEY_DAYS} days. The app reminds you two weeks before, and then you only repeat this step.</p>
          <div className="actions"><Button onClick={() => to(LAST - 1)}>Back</Button><Button kind="primary" type="submit" busy={busy}>{busy ? "Asking LinkedIn" : "Check and connect"}</Button></div>
        </form>
      )}
      {step < LAST && <div className="actions">{step > 1 && <Button onClick={() => to(step - 1)}>Back</Button>}<Button kind="primary" onClick={() => to(step + 1)}>Next</Button></div>}
    </Dialog>
  );
}
