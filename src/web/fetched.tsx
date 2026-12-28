/** Videos from a link, and the search for competitors by keywords. The app gets both by itself, with a free program that the owner allows once. */
import { useEffect, useState } from "react";
import { type CompetitorsPage, PLACE_NAMES, PROFILE_KINDS, type ProfileKind } from "../shared/competitors.ts";
import { type FindsView, LONGEST_FIND } from "../shared/finds.ts";
import { type FoundChannel, type FoundVideo, HELPER, type HelperView, type KeywordView, type LinkInfo, type LinkView, MOST_KEYWORD, MOST_KEYWORDS } from "../shared/fetched.ts";
import { api } from "./api.ts";
import { Cost } from "./find-competitors.tsx";
import { AddFinds } from "./finds.tsx";
import { showMoment } from "./format.ts";
import { apiAddress } from "./here.ts";
import { Icon } from "./icons.tsx";
import { Link } from "./router.tsx";
import { Badge, Button, Field, Loading, Notice, Segments, useAction, useLoad, useToast } from "./ui.tsx";
import { showLength } from "./uploads.tsx";
import { count, Out, showAgo } from "./watching.tsx";

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** What the last search found, and whether the downloader is there. It is read again while the app works. */
export function useKeywords() {
  const { data, error, reload, set } = useLoad(() => api.get<KeywordView>("/competitors/keywords"), []);
  const working = !!data && (data.working !== null || data.helper.working !== null);
  useEffect(() => {
    if (!working) return;
    const timer = setInterval(() => void reload(), 1_000);
    return () => clearInterval(timer);
  }, [working, reload]);
  return { data, error, reload, set };
}

export interface Fetched { id: string; info: LinkInfo; video: File; /** Some networks keep it apart. */ sound: File | null }
export const forget = (id: string): void => void api.delete(`/competitors/links/${id}`).catch(() => undefined);

/** The server gets the video, and this page takes it from there. null: the owner has closed the window. */
export async function fetchVideo(url: string, began: (id: string) => void, gone: () => boolean): Promise<Fetched | null> {
  let v = await api.post<LinkView>("/competitors/links", { url });
  began(v.id);
  while (v.state === "working") {
    await wait(700);
    if (gone()) return null;
    v = await api.get<LinkView>(`/competitors/links/${v.id}`);
  }
  if (v.state === "failed" || !v.info) throw new Error(v.problem ?? "The app could not get this video.");
  const take = async (kind: "video" | "sound") => {
    const n = v.files.findIndex((f) => f.kind === kind);
    if (n < 0) return null;
    const r = await fetch(apiAddress(`/competitors/links/${v.id}/${n}`));
    if (!r.ok) throw new Error("The app could not hand over this video. Try again.");
    return new File([await r.blob()], kind, { type: v.files[n]!.type });
  };
  const video = await take("video"), sound = await take("sound");
  if (!video) throw new Error("There is no video at this address.");
  return gone() ? null : { id: v.id, info: v.info, video, sound };
}

/** Asks once for the small program. Nothing is downloaded before the owner presses the button. */
export function GetHelper({ helper, set }: { helper: HelperView; set: (v: KeywordView) => void }) {
  const [busy, run] = useAction();
  if (helper.here) return null;
  if (!helper.possible) return <Notice kind="warn" title="This does not work on this kind of computer">There is no {HELPER.name} for it. You can still add videos as files.</Notice>;
  if (helper.working) return <div role="status"><span className="spinner" aria-hidden /> <strong>{helper.working}</strong></div>;
  return (
    <Notice kind={helper.problem ? "bad" : "info"} title={helper.problem ? "That did not work" : "One small step first"}>
      {helper.problem ? <p>{helper.problem}</p> : (
        <p>To get videos from the networks, the app needs the free program <Out to={HELPER.home}>{HELPER.name}</Out>. It has 25 to 45 MB, comes from {HELPER.from}, and stays in the data folder of this app. When a network changes, the app gets a newer version by itself.</p>
      )}
      <div className="actions start"><Button kind="primary" busy={busy} onClick={() => void run(async () => set(await api.post<KeywordView>("/competitors/helper")))}>{helper.problem ? "Try again" : `Get ${HELPER.name}`}</Button></div>
    </Notice>
  );
}

const quoted = (words: string[]) => words.map((w) => `“${w}”`).join(", ");
const SORTS = [["views", "Most watched"], ["at", "Newest"]] as const;
const FEW = 10;

export function Keywords({ page, set, finds, changed, sent }: { page: CompetitorsPage; set: (p: CompetitorsPage) => void; finds: { data: FindsView | null; set: (v: FindsView) => void }; /** Somebody was added. */ changed: () => void; sent: () => void }) {
  const { data, error, reload, set: put } = useKeywords();
  const { by, needs, working: searching, room, found } = page.finder;
  const [words, setWords] = useState<string | null>(null);
  const [where, setWhere] = useState<string | null>(null);
  const [nets, setNets] = useState<ProfileKind[]>(() => (found?.on.length ? found.on : ["instagram", "facebook", "tiktok", "x", "snapchat"]));
  const [busy, run] = useAction();
  const [doing, setDoing] = useState("");
  const [sort, setSort] = useState<"views" | "at">("views");
  const [most, setMost] = useState(FEW);
  const [reading, setReading] = useState<FoundVideo | null>(null);
  const toast = useToast();
  if (!data) return <Loading error={error} />;
  const { helper, working, problem, last } = data;
  const now = { words: words ?? last?.words ?? "", where: where ?? last?.where ?? "" };
  const ready = now.words.trim().length > 1;
  const canAsk = !busy && ready && !needs.length && searching === null && room > 0;
  const act = (what: string, work: () => Promise<unknown>) => { setDoing(what); void run(work).then(() => setDoing("")); };
  const look = () => act("look", async () => { setMost(FEW); put(await api.post<KeywordView>("/competitors/keywords", now)); });
  const add = (c: FoundChannel) => act(c.url, async () => {
    await api.post("/competitors", { name: c.name.slice(0, 80) || "Without a name", site: "", about: "", places: [{ address: c.url }] });
    await reload();
    changed();
    toast(`${c.name} is on your list now. The app reads its videos from now on.`);
  });
  const videos = (last?.videos ?? []).toSorted((a, b) => (b[sort] ?? 0) - (a[sort] ?? 0));
  return (
    <div className="stack">
      <section className="card finder" aria-labelledby="keywords">
        <h2 id="keywords">Find competitors by keywords</h2>
        <p>Type what your customers would type. The app then shows who makes videos about it, and what people watch most.</p>
        <form className="stack" onSubmit={(e) => { e.preventDefault(); if (helper.here && ready && !working) look(); }}>
          <div className="keyword-fields">
            <Field label="Keywords" help={`Up to ${MOST_KEYWORDS}, with a comma between them.`}>{(p) => <input {...p} type="search" value={now.words} maxLength={(MOST_KEYWORD + 2) * MOST_KEYWORDS} onChange={(e) => setWords(e.target.value)} placeholder="barber shop, beard trim, men's haircut" />}</Field>
            <Field label="Where (optional)">{(p) => <input {...p} value={now.where} maxLength={MOST_KEYWORD} onChange={(e) => setWhere(e.target.value)} placeholder="Bristol" />}</Field>
          </div>
          <GetHelper helper={helper} set={put} />
          {working ? <div className="row between" role="status"><span><span className="spinner" aria-hidden /> <strong>{working}</strong></span><Button kind="quiet" busy={busy} onClick={() => act("stop", async () => put(await api.post<KeywordView>("/competitors/keywords/stop")))}>Cancel</Button></div> : (
            <div className="actions start">
              <Button kind={helper.here ? "primary" : "normal"} type="submit" busy={doing === "look"} disabled={busy || !helper.here || !ready}>{doing !== "look" && <Icon name="search" />}Search YouTube</Button>
              <Button busy={doing === "web"} disabled={!canAsk} onClick={() => act("web", async () => set(await api.post<CompetitorsPage>("/competitors/search", now)))}>Search the web with your AI</Button>
            </div>
          )}
          <fieldset className="profile-search">
            <legend>Or look for their profiles on</legend>
            <div className="nets">{PROFILE_KINDS.map((k) => <label key={k} className="choice"><input type="checkbox" checked={nets.includes(k)} onChange={() => setNets(PROFILE_KINDS.filter((x) => (x === k) !== nets.includes(x)))} /> <span>{PLACE_NAMES[k]}</span></label>)}</div>
            <div className="actions start"><Button busy={doing === "profiles"} disabled={!canAsk || !nets.length} onClick={() => act("profiles", async () => set(await api.post<CompetitorsPage>("/competitors/search", { ...now, networks: nets })))}>{doing !== "profiles" && <Icon name="search" />}Find profiles with your AI</Button></div>
          </fieldset>
        </form>
        {problem && <Notice kind="bad" title="The search did not work">{problem}</Notice>}
        <div className="help"><p>YouTube costs nothing. The other two searches use your AI. One finds businesses with a website, the other finds profiles, also of businesses without a website.</p>{by && !needs.length && <Cost by={by} last={page.finder.found?.cost ?? null} />}{needs.length > 0 && <p>For your AI, first {needs[0] === "business" ? <Link to="/business">describe your business</Link> : <Link to="/settings">add an AI model that can search the web</Link>}.</p>}
          <p>The app does not sign in to these networks. Your AI finds the profiles that search engines know, so small and new ones can be missing.</p></div>
      </section>
      {found && !found.list.length && !searching && !page.finder.problem && (
        <Notice kind="info" title={found.on.length ? "The search found no new profiles" : "The web search found no new businesses"}><p>Your AI searched on {showMoment(found.at)}{found.wish && <> for {quoted([found.wish])}</>}{found.on.length > 0 && ` on ${found.on.map((k) => PLACE_NAMES[k]).join(", ")}`}.{found.dropped > 0 && (found.on.length ? " What it suggested was not in the search results, or you know it already." : " The websites it suggested could not be opened, or you know them already.")} Try simpler words, or another place.{!!last?.videos.length && " The list below is only from YouTube."}</p></Notice>
      )}
      {last && !working && last.videos.length === 0 && <p className="muted">YouTube has nothing for {last.words}{last.where && ` in ${last.where}`}. Try fewer or simpler words.</p>}
      {last && last.channels.length > 0 && (
        <section aria-labelledby="channels">
          <h2 id="channels">On YouTube: who makes videos about it</h2>
          <p className="muted">For {last.words}{last.where && `, ${last.where}`}. Searched on {showMoment(last.at)}. Not everybody here is a business, so look before you add somebody.</p>
          <ul className="list found-channels">{last.channels.map((c) => (
            <li key={c.url} className="row">
              <div className="grow">
                <strong><Out to={c.url}>{c.name}</Out></strong>
                <span className="muted">{count(c.videos, "video")} here{c.views !== null && `, ${count(c.views, "view")}`}, for {quoted(c.words)}</span>
                {c.best && <span className="muted">Best known: <Out to={c.best.url}>{c.best.title}</Out></span>}
              </div>
              {c.competitorId !== null ? <Link to={`/competitors/${c.competitorId}`}>On your list</Link> : (
                <span className="row">
                  <Button busy={doing === c.url} disabled={busy || room < 1} onClick={() => add(c)}>Add as a competitor</Button>
                  <button type="button" className="link" disabled={busy} aria-label={`${c.name} is no competitor`} onClick={() => act("away", async () => put(await api.post<KeywordView>("/competitors/keywords/dismiss", { url: c.url })))}>No competitor</button>
                </span>
              )}
            </li>
          ))}</ul>
        </section>
      )}
      {videos.length > 0 && (
        <section aria-labelledby="watched">
          <div className="row between"><h2 id="watched">On YouTube: what people watch</h2><Segments label="Order" value={sort} options={SORTS} onChange={setSort} /></div>
          <ul className="list found-channels">{videos.slice(0, most).map((v) => (
            <li key={v.url} className="row">
              <div className="grow">
                <strong><Out to={v.url}>{v.title}</Out></strong>
                <span className="muted">{[v.by, v.views !== null && count(v.views, "view"), v.at && showAgo(v.at), v.seconds && showLength(v.seconds)].filter(Boolean).join(" · ")}{v.words.length > 1 && <> <Badge tone="info">{v.words.length} keywords</Badge></>}</span>
              </div>
              {(v.seconds ?? 0) > LONGEST_FIND ? <span className="muted">Too long to read</span> : <Button disabled={!finds.data} onClick={() => setReading(v)}>Read this video</Button>}
            </li>
          ))}</ul>
          {videos.length > most && <div className="actions start"><Button onClick={() => setMost(most + 20)}>Show more</Button></div>}
        </section>
      )}
      {reading && finds.data && <AddFinds view={finds.data} links={[reading.url]} onClose={() => setReading(null)} set={finds.set} sent={sent} />}
    </div>
  );
}
