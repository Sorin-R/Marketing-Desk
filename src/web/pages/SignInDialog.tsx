import { type FormEvent, type ReactNode, useEffect, useState } from "react";
import { APP_NAME } from "../../shared/app.ts";
import { PINTEREST_SCOPES, TIKTOK_SCOPES } from "../../shared/signin.ts";
import type { ConnectorInfo, SignInView } from "../../shared/types.ts";
import { api, ApiError, errorText } from "../api.ts";
import { useApp } from "../app.tsx";
import { Fields, firstValues, type Values } from "../fields.tsx";
import { B, Copy, Go, Steps, useStep } from "../guide.tsx";
import { Button, Dialog, Field, Notice, useToast } from "../ui.tsx";

interface Guide {
  title: string;
  /** Everything before the sign-in, which is the same for all. */
  steps: { title: string; body: (back: string) => ReactNode }[];
  /** What the user will see on the network's own page. */
  there: ReactNode;
  after?: ReactNode;
}

const GUIDES: Record<string, Guide> = {
  pinterest: {
    title: "Connect Pinterest",
    steps: [
      {
        title: "Before you start",
        body: () => (
          <>
            <p>Pinterest lets programs post only through a free “app” of your own. You ask for it with a form, somebody at Pinterest looks at it, and the answer comes by email. Pinterest does not say how long that takes. You can close this window and go on later.</p>
            <h3>What you need first</h3>
            <ol className="guide">
              <li>A <B>Pinterest business account</B> with a confirmed email address. It is free, and you can turn a personal account into one.</li>
              <li>The address of a <B>privacy policy</B> on a website of yours. Pinterest checks that it opens.</li>
            </ol>
            <h3>What works</h3>
            <p>The app pins up to 5 pictures or a video to a board, with a link, and reads how the pins do. You can delete pins from here. Changing them works only if Pinterest allows it for your app.</p>
            <Notice title="At first, only you see the pins">Pinterest starts every app with a trial. Pins from a trial are visible only to you. To show them to everyone, you ask for Standard access later, with a short screen video of the sign-in.</Notice>
          </>
        ),
      },
      {
        title: "Ask for an app",
        body: () => (
          <>
            <div className="actions start"><Go to="https://developers.pinterest.com/apps/">Open My apps at Pinterest</Go></div>
            <ol className="guide">
              <li>Sign in with your business account, and read and accept the terms for developers.</li>
              <li>Press <B>Connect app</B> and fill in the form. The name needs at least 3 letters or numbers and must not contain “Pinterest”.</li>
              <li>Describe exactly what you want to do. For example: a program on my own computer that publishes pins of my business to my own boards, and reads how they do.</li>
              <li>Send the request for trial access, and wait for the email. Then go on here.</li>
            </ol>
          </>
        ),
      },
      {
        title: "Return address",
        body: (back) => (
          <>
            <p>Pinterest has to know where to send you back after the sign-in. That is this app.</p>
            <div className="actions start"><Go to="https://developers.pinterest.com/apps/">Open My apps at Pinterest</Go></div>
            <ol className="guide">
              <li>Press <B>Manage</B> at your app and open the <B>Configure</B> tab.</li>
              <li>Go to <B>Redirect URIs</B>, enter this address, and press <B>Add</B>:<div className="copies"><Copy text={back} /></div></li>
              <li>Keep the page open. It also shows the <B>App ID</B> and the <B>App secret key</B> for the next step.</li>
            </ol>
          </>
        ),
      },
    ],
    there: <>Pinterest asks whether your app may use your account ({PINTEREST_SCOPES.length} rights: read and write boards and pins, and read your profile). Allow it.</>,
  },
  youtube: {
    title: "Connect YouTube",
    steps: [
      {
        title: "Before you start",
        body: () => (
          <>
            <p>Google gives you two free keys of your own. Nobody has to check anything. Plan about 10 minutes.</p>
            <h3>What you need first</h3>
            <ol className="guide">
              <li>The <B>Google account</B> of your YouTube channel.</li>
              <li>A <B>YouTube channel</B>. If you have none, open YouTube, press your picture, and create one.</li>
            </ol>
            <h3>What works</h3>
            <p>The app publishes videos of up to 50 MB with a title and a description, changes both later, deletes videos, and reads views, likes and comments. It cannot post plain text or pictures, because YouTube offers that to no program.</p>
          </>
        ),
      },
      {
        title: "Get the keys",
        body: () => (
          <>
            <div className="actions start"><Go to="https://console.cloud.google.com/auth/overview/personal">Open the setup page at Google</Go></div>
            <ol className="guide">
              <li>Sign in with the Google account of your channel. The keys will work <B>only for this account</B>.</li>
              <li>This page is Google's “Personal mode”, for people who are the only user of their app. Follow it, and give your project a name, for example “Marketing”.</li>
              <li>When it asks for the application type, choose <B>Desktop app</B>. If there is a box <B>Use this client for an AI-powered agent</B>, leave it empty. Then read Google's terms, tick them, and press <B>Continue</B>.</li>
              <li>Google shows a <B>Client ID</B> and a <B>Client secret</B>. Copy both before you close that window, and keep them for the last step: Google shows the whole secret <B>only this once</B>.</li>
            </ol>
            <p className="help">Do you already have a project at Google that is not in Personal mode? Make a new one here. In an unfinished project of the other kind, Google ends every sign-in after 7 days.</p>
          </>
        ),
      },
      {
        title: "Switch on YouTube",
        body: () => (
          <>
            <p>Your new project may not talk to YouTube yet.</p>
            <div className="actions start"><Go to="https://console.cloud.google.com/apis/library/youtube.googleapis.com">Open YouTube Data API v3</Go></div>
            <ol className="guide">
              <li>Look at the top of the page: the <B>project</B> you just made has to be chosen there.</li>
              <li>Press <B>Enable</B>.</li>
            </ol>
            <p className="help">Google allows 100 uploads a day for free, and enough other requests for this app.</p>
          </>
        ),
      },
    ],
    there: <>Choose the Google account of your channel, and allow the app to manage it. If you have several channels, choose the right one.</>,
  },
  "google-business": {
    title: "Connect your Google Business Profile",
    steps: [
      {
        title: "Before you start",
        body: () => (
          <>
            <p>This brings your <B>Google reviews</B> into the Inbox, where you answer them. It also publishes posts on your profile in Google Search and Maps. It is free, but Google looks at each request first. Google writes that this takes up to 14 days. You can close this window and go on later.</p>
            <h3>What you need first</h3>
            <ol className="guide">
              <li>A <B>Google Business Profile</B> that is verified and at least 60 days old, with the address of your website in it.</li>
              <li>The <B>Google account</B> that is an owner or a manager of this profile.</li>
            </ol>
            <h3>What works</h3>
            <p>Reading the reviews of the last 12 months, answering them, and changing an answer. Posts with up to 1,500 characters and one picture, for which a Facebook Page has to be connected here too. The app never answers a review by itself.</p>
          </>
        ),
      },
      {
        title: "Get the keys",
        body: () => (
          <>
            <Notice title="Did you connect YouTube here with the same Google account?">Then you have a project and two keys already. Use them again, and go on with the next step.</Notice>
            <div className="actions start"><Go to="https://console.cloud.google.com/auth/overview/personal">Open the setup page at Google</Go></div>
            <ol className="guide">
              <li>Sign in with the Google account of your business profile. The keys will work <B>only for this account</B>.</li>
              <li>Give your project a name, for example “Marketing”, and choose <B>Desktop app</B> as the application type. If there is a box <B>Use this client for an AI-powered agent</B>, leave it empty.</li>
              <li>Read Google's terms, tick them, and press <B>Continue</B>.</li>
              <li>Copy the <B>Client ID</B> and the <B>Client secret</B> before you close that window. Google shows the whole secret <B>only this once</B>. You need both in the last step.</li>
            </ol>
          </>
        ),
      },
      {
        title: "Ask for permission",
        body: () => (
          <>
            <div className="actions start"><Go to="https://console.cloud.google.com/home/dashboard">Open your project</Go><Go to="https://support.google.com/business/contact/api_default">Open Google's form</Go></div>
            <ol className="guide">
              <li>On the page of your project, copy the <B>project number</B>. It has only digits. The project ID is something else.</li>
              <li>In the form, choose <B>Application for Basic API Access</B>.</li>
              <li>Fill it in with the project number, your website, and an email address that is an owner or a manager of the profile.</li>
              <li>The form also asks whether your profile has been <B>verified for 60 days</B>. If it has not, wait with the form until then. To the question whether your project is on a list of allowed projects already, the answer is <B>No</B>.</li>
              <li>If Google asks what it is for, say it as it is. For example: a program on my own computer that shows me the reviews of my own business, sends the answers I write, and publishes my posts.</li>
              <li>Send it, and wait for the email. Then go on here.</li>
            </ol>
          </>
        ),
      },
      {
        title: "Switch on three services",
        body: () => (
          <>
            <p>Do this after Google has said yes. Google shows the first one only then. On each page, check that your project is chosen at the top, and press <B>Enable</B>.</p>
            <div className="actions start">
              <Go to="https://console.cloud.google.com/apis/library/mybusiness.googleapis.com">Google My Business API</Go>
              <Go to="https://console.cloud.google.com/apis/library/mybusinessaccountmanagement.googleapis.com">My Business Account Management API</Go>
              <Go to="https://console.cloud.google.com/apis/library/mybusinessbusinessinformation.googleapis.com">My Business Business Information API</Go>
            </div>
          </>
        ),
      },
    ],
    there: <>Choose the Google account that looks after your business profile, and allow the app to manage it.</>,
  },
  tiktok: {
    title: "Connect TikTok",
    steps: [
      {
        title: "Before you start",
        body: () => (
          <>
            <p>TikTok lets programs send videos only through an “app” of your own. For your own account, a test version of it (a “sandbox”) is enough, and nobody has to check that one. Plan about 20 minutes.</p>
            <h3>What works</h3>
            <ol className="guide">
              <li><B>Into your TikTok inbox.</B> The app sends the video. TikTok shows you a message, and you paste the text and post it in the TikTok app. This is the way to choose first.</li>
              <li><B>Straight onto your profile.</B> Until TikTok has checked an app, only you see these videos, and your account has to be private. TikTok's rules say no to apps that somebody uses only for their own accounts, so do not count on passing that check.</li>
            </ol>
            <p className="help">Only videos work, up to 50 MB. Changing and deleting them is something you do in the TikTok app. TikTok does not write anywhere whether everyone can see a video that a sandbox put into your inbox. You will find out with the first one.</p>
          </>
        ),
      },
      {
        title: "Make the app",
        body: () => (
          <>
            <div className="actions start"><Go to="https://developers.tiktok.com/apps/">Open Manage apps at TikTok</Go></div>
            <ol className="guide">
              <li>Sign in, or make a developer account with your email address.</li>
              <li>Press <B>Connect an app</B> and choose who owns it: yourself, or an organisation.</li>
              <li>On the page of the app, move the switch beside its name to <B>Sandbox</B>.</li>
              <li>Press <B>Create Sandbox</B>, enter a name, and press <B>Confirm</B>.</li>
            </ol>
          </>
        ),
      },
      {
        title: "Set it up",
        body: (back) => (
          <>
            <p>All of this is on the page of your sandbox.</p>
            <ol className="guide">
              <li>Fill in <B>App details</B>. Under Platforms, choose <B>Desktop</B>.</li>
              <li>Press <B>Add products</B> and add <B>Login Kit</B> and <B>Content Posting API</B>. If you may want videos straight on your profile, switch on Direct Post there.</li>
              <li>At Login Kit, enter this <B>Redirect URI</B> for Desktop:<div className="copies"><Copy text={back} /></div></li>
              <li>Under <B>Scopes</B>, all of these have to be in the list:<div className="copies">{TIKTOK_SCOPES.map((s) => <Copy key={s} text={s} />)}</div></li>
              <li>Press <B>Apply changes</B>.</li>
              <li>Open <B>Sandbox settings</B>. Under Target users, press <B>Add account</B> and sign in with the TikTok account you want to post to. TikTok says that it can take an hour until it appears.</li>
            </ol>
            <p className="help">The <B>Client key</B> and the <B>Client secret</B> for the next step are also on that page. Take those of the sandbox, not of Production.</p>
          </>
        ),
      },
    ],
    there: <>Sign in with the TikTok account that you added as a target user. Leave every switch on that TikTok shows, and allow it.</>,
  },
  x: {
    title: "Connect X",
    steps: [
      {
        title: "Before you start",
        body: () => (
          <>
            <p>X lets programs post only through an “app” of your own, and it is the only network here that <B>charges for it</B>. You buy credits at X in advance. This app gets nothing of that money.</p>
            <h3>What X charges (December 2026)</h3>
            <ol className="guide">
              <li>A post: <B>1.5 cents</B>. With a link in the text: <B>20 cents</B>.</li>
              <li>Deleting a post: 1 cent. Changing one: the same as a new post.</li>
              <li>A picture description for blind people: half a cent.</li>
              <li>Reading how your posts do: about 3 cents for each post in total, and 1 cent a day for the followers. You can leave this out.</li>
            </ol>
            <p className="help">All prices are in US dollars. The up-to-date list is on <a href="https://docs.x.com/x-api/getting-started/pricing" target="_blank" rel="noreferrer">docs.x.com</a>. A tip: put the link in your profile, and leave it out of the text.</p>
          </>
        ),
      },
      {
        title: "Make the app",
        body: () => (
          <>
            <div className="actions start"><Go to="https://console.x.com">Open the console of X</Go></div>
            <ol className="guide">
              <li>Sign in with your X account, and read and accept the agreement for developers.</li>
              <li>Press <B>New App</B> or <B>Create App</B>. Enter a name, a description, and what it is for. For example: publishing posts of my own business to my own account.</li>
              <li>X may show keys right away. You need none of these, so you can leave them.</li>
              <li>Buy a few credits. Then set a <B>spending limit</B>, so that it can never cost more than you want.</li>
            </ol>
          </>
        ),
      },
      {
        title: "Set up the sign-in",
        body: (back) => (
          <>
            <div className="actions start"><Go to="https://console.x.com">Open the console of X</Go></div>
            <ol className="guide">
              <li>Open your app and find the settings for <B>user authentication</B> (OAuth 2.0).</li>
              <li>As the type of app, choose <B>Web App</B> or <B>Automated App or Bot</B>. Only these two get a secret.</li>
              <li>If X asks for permissions, choose the one that may read <B>and write</B>.</li>
              <li>Enter this <B>callback URL</B>, exactly like this:<div className="copies"><Copy text={back} /></div></li>
              <li>If X asks for a website, enter the one of your business. Then save.</li>
              <li>X now shows the <B>Client ID</B> and the <B>Client Secret</B>. It shows the secret <B>only once</B>, so copy both right away.</li>
            </ol>
          </>
        ),
      },
    ],
    there: <>X shows what your app may do: read and write posts, send pictures and videos, and stay connected. Allow it.</>,
  },
};

/** One guide for every network where the user signs in on the network's own page. */
export function SignInDialog({ connector: c, onClose }: { connector: ConnectorInfo; onClose: () => void }) {
  const { accounts, state, reload } = useApp();
  const toast = useToast();
  const guide = GUIDES[c.network]!;
  const last = guide.steps.length + 1;
  const known = accounts.some((a) => a.network === c.network);
  const back = c.back ?? "";
  const [step, setStep] = useStep(`${c.network}-guide-step`, last, known ? last : null);
  const [keys, setKeys] = useState<Values>(() => firstValues(c.fields));
  const [answers, setAnswers] = useState<Values>({});
  const [open, setOpen] = useState<{ ticket: string; address: string } | null>(null);
  const [view, setView] = useState<SignInView | null>(null);
  const [pasted, setPasted] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const stage = open ? (view?.stage ?? "waiting") : "keys";
  // The network can send the user back only to the computer on which the browser runs.
  const elsewhere = URL.canParse(back) && !["localhost", "127.0.0.1"].includes(location.hostname) && ["localhost", "127.0.0.1"].includes(new URL(back).hostname);

  const restart = (why: string | null = null) => {
    setOpen(null);
    setView(null);
    setPasted("");
    setError(why);
  };
  const to = (n: number) => {
    setStep(n);
    restart();
  };
  const show = (v: SignInView) => {
    if (v.stage === "failed") return restart(v.error ?? "It did not work.");
    if (v.stage === "asking" && view?.stage !== "asking") setAnswers(firstValues(v.fields ?? []));
    setView(v);
    if (v.stage === "done") {
      void reload();
      toast(`${v.account?.label ?? c.name} is connected.`);
      onClose();
    }
  };

  // The user is on another page now, so the app looks for the end of it by itself.
  useEffect(() => {
    if (!open || stage !== "waiting") return;
    let over = false;
    const timer = setInterval(() => {
      api.get<SignInView>(`/signin/${open.ticket}`).then((v) => { if (!over) show(v); }, (e: unknown) => {
        // A lost connection may come back. A forgotten sign-in does not.
        if (!over && e instanceof ApiError && e.status === 409) restart(errorText(e));
      });
    }, 1500);
    return () => {
      over = true;
      clearInterval(timer);
    };
  });

  const act = (work: () => Promise<unknown>) => async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (x) {
      setError(errorText(x));
    }
    setBusy(false);
  };
  const start = act(async () => setOpen(await api.post<{ ticket: string; address: string }>("/signin", { network: c.network, fields: keys })));
  const paste = act(async () => show(await api.post<SignInView>(`/signin/${open!.ticket}/address`, { address: pasted })));
  const finish = act(async () => show(await api.post<SignInView>(`/signin/${open!.ticket}/answers`, { fields: answers })));
  const bad = error && <Notice kind="bad" title="It did not work">{error}</Notice>;
  // The saved keys are used when both boxes stay empty.
  const fields = c.fields.map((f) => (known ? { ...f, required: false } : f));

  const pasteForm = (
    <form onSubmit={(e) => void paste(e)}>
      <p>{elsewhere ? `${c.name} sends you to an address that works only on the computer where ${APP_NAME} runs. So at the end your browser says that it cannot open the page. That is fine.` : "Did your browser say at the end that it cannot open the page?"} Copy the whole address of that page and paste it here:</p>
      <Field label="Address of the last page">{(p) => <input {...p} type="text" inputMode="url" autoComplete="off" spellCheck={false} required value={pasted} onChange={(e) => setPasted(e.target.value)} placeholder={`${back}?…`} />}</Field>
      <div className="actions start"><Button type="submit" busy={busy}>Go on with this address</Button></div>
    </form>
  );

  return (
    <Dialog title={guide.title} onClose={onClose} wide>
      <Steps titles={[...guide.steps.map((s) => s.title), "Sign in"]} step={step} to={to} />
      {step < last && (
        <>
          {guide.steps[step - 1]!.body(back)}
          <div className="actions">{step > 1 && <Button onClick={() => to(step - 1)}>Back</Button>}<Button kind="primary" onClick={() => to(step + 1)}>Next</Button></div>
        </>
      )}
      {step === last && stage === "keys" && (
        <form onSubmit={(e) => void start(e)}>
          <p>{known ? `The app still knows the two keys of your ${c.name} app. Leave both boxes empty to use them, or enter new ones.` : `Enter the two keys of your ${c.name} app. They are not your password: you sign in on the page of ${c.name} itself.`}</p>
          <Fields fields={fields} values={keys} set={setKeys} />
          {bad}
          <p className="help">The keys go only to {c.name} and are saved encrypted.</p>
          <div className="actions"><Button onClick={() => to(last - 1)}>Back</Button><Button kind="primary" type="submit" busy={busy}>Go on</Button></div>
        </form>
      )}
      {step === last && stage === "waiting" && (
        <>
          <div className="actions start"><a className="button primary" href={open!.address} target="_blank" rel="noreferrer">Sign in at {c.name} <span aria-hidden>↗</span></a></div>
          <p>{guide.there} Then come back to this window. It goes on by itself.</p>
          <p className="muted" role="status"><span className="spinner" aria-hidden /> Waiting for you to say yes at {c.name}.</p>
          {bad}
          {elsewhere ? pasteForm : <details><summary>The last page did not open</summary>{pasteForm}</details>}
          {state.mode === "computer" && !elsewhere && <p className="help">Does {c.name} say that the address is wrong? Then this one is missing in your app there: <Copy text={back} /></p>}
          <div className="actions"><Button onClick={() => restart()}>Start again</Button></div>
        </>
      )}
      {step === last && stage === "asking" && (
        <form onSubmit={(e) => void finish(e)}>
          <Notice kind="good" title={`You are signed in as ${view!.who}`}>Now choose how the app should post there. You can change this later with Connect again.</Notice>
          <Fields fields={view!.fields ?? []} values={answers} set={setAnswers} />
          {bad}
          <div className="actions"><Button onClick={() => restart()}>Use another account</Button><Button kind="primary" type="submit" busy={busy}>{busy ? "Connecting" : "Connect"}</Button></div>
        </form>
      )}
    </Dialog>
  );
}
