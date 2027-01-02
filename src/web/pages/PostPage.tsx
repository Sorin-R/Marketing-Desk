import { useEffect, useMemo, useRef, useState } from "react";
import { judge } from "../../shared/judge.ts";
import { arrange } from "../../shared/networks.ts";
import { fieldsFor, filesFor, filledIn, type Hint, hasOf, type Options, settleOptions, takeOver, unfilled, type Version } from "../../shared/options.ts";
import { pictureFor, type Shape, shape, shapeOf, spotOf } from "../../shared/pictures.ts";
import { utcToLocal } from "../../shared/time.ts";
import type { MediaItem, Post, Target } from "../../shared/types.ts";
import { PostActions } from "../actions.tsx";
import { api } from "../api.ts";
import { useApp } from "../app.tsx";
import { CoverDialog, type CoverPlace } from "../cover.tsx";
import { FilmShapeDialog, FilmShapes, shapeName } from "../film-shape.tsx";
import { postName, showLocal, showSize } from "../format.ts";
import { ChannelChecks, type Checked, formProblem, newUsual, OptionFields, OptionLines, type Patch, patched } from "../options.tsx";
import { addFiles, PicturePicker, POST_FILES, readyForPost, UploadButton, useStop } from "../uploads.tsx";
import type { Video } from "../../shared/videos.ts";
import { beside, EVERYTHING, NetworkFinder, parts } from "../networks.tsx";
import { SeriesDialog, type SeriesWork } from "../series.tsx";
import { NextFreeButton } from "../slots.tsx";
import { OpeningsDialog, ReadingCheck } from "../openings.tsx";
import { withOpening } from "../../shared/reading.ts";
import { FitPicture, fitPicture, fitShape, PictureDialog, refuse, ShapesInPost, useStudio } from "../pictures.tsx";
import { EditButton } from "../editor.tsx";
import { ApproveDialog, Counter, FilesThere, MediaThumb, TargetResult, usesTitle } from "../posts.tsx";
import { go, Link, usePath, useUnsaved } from "../router.tsx";
import { Title } from "../title.tsx";
import { Button, ConfirmButton, Dialog, Field, Loading, Notice, StatusBadge, useAction, useLoad, useToast } from "../ui.tsx";

interface Choice {
  network: string;
  accountId: number | null;
  /** Its own words and settings. null: like the post, and like the channel. */
  text: string | null;
  title?: string | null;
  options?: Options | null;
  /** Its own files. null: those of the post. */
  media?: MediaItem[] | null;
}
interface Draft {
  title: string;
  campaign: string;
  text: string;
  media: MediaItem[];
  targets: Choice[];
  scheduledLocal: string | null;
}
const keyOf = (t: { network: string; accountId: number | null }) => `${t.network}/${t.accountId ?? "assisted"}`;
const LOCKED = ["sent", "done", "unknown", "sending", "removed"];
const isFilm = (m: MediaItem) => m.mime.startsWith("video/");

export function PostPage({ id }: { id: number | null }) {
  const { query } = usePath();
  const { data: post, error, set, reload } = useLoad<Post | "new">(() => (id === null ? Promise.resolve("new" as const) : api.get<Post>(`/posts/${id}`)), [id]);
  const watching = post !== null && post !== "new" && post.status === "approved" && post.targets.some((t) => t.status === "queued" || t.status === "sending");
  useEffect(() => {
    if (!watching) return;
    const timer = setInterval(() => void reload(), 3000);
    return () => clearInterval(timer);
  }, [watching, reload]);
  if (!post) return <Loading error={error} />;
  if (post !== "new" && (post.status === "approved" || post.status === "finished")) return <PostView post={post} onChange={set} />;
  const at = query.get("at");
  const copy = post === "new" ? (history.state as { copy?: Draft } | null)?.copy : undefined;
  const start: Draft = post === "new"
    ? (copy ?? { title: "", campaign: "", text: "", media: [], targets: [], scheduledLocal: at && /^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(at) ? at : null })
    : { title: post.title, campaign: post.campaign, text: post.text, media: post.media, targets: post.targets.filter((t) => !LOCKED.includes(t.status)).map(({ network, accountId, text, title, options, media }) => ({ network, accountId, text, title, options, media })), scheduledLocal: post.scheduledLocal };
  return <Editor key={post === "new" ? "new" : `${post.id}/${post.updatedAt}`} post={post === "new" ? null : post} start={start} onSaved={set} />;
}

/** After approval the text is fixed. Changing it means taking the approval back, or changing what is online, channel by channel. */
function PostView({ post, onChange }: { post: Post; onChange: (p: Post) => void }) {
  const over = (t: Target) => t.status === "removed" || t.status === "skipped";
  // One text for each version that people can see, or will see.
  const shown = post.targets.every(over) ? post.targets : post.targets.filter((t) => !over(t));
  const versions = [...Map.groupBy(shown, (t) => t.text ?? post.text).entries()];
  // Which file goes where, in the shape that goes out.
  const files = [...Map.groupBy(post.targets.flatMap((t) => filesFor(post, t).map((m) => ({ m, t, item: pictureFor(t.network, m, t.settled) }))), (x) => x.item.id).values()];
  return (
    <>
      <div className="page-head"><h1>{postName(post)}</h1><StatusBadge status={post.status} /></div>
      {post.scheduledLocal && <p className="muted">{post.status === "approved" ? "Planned for" : "Time:"} {showLocal(post.scheduledLocal, { weekday: "long", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" })}</p>}
      <section className="card" aria-labelledby="where">
        <h2 id="where">Channels</h2>
        <ul className="targets">{post.targets.map((t) => <TargetResult key={t.id} post={post} target={t} onChange={onChange} open />)}</ul>
      </section>
      <section className="card" aria-labelledby="what">
        <h2 id="what">Content</h2>
        {versions.length > 1 ? versions.map(([text, list]) => <div key={list[0]!.id} className="text-version"><h3>{list.map((t) => t.networkName).join(", ")}</h3><p className="post-text">{text}</p></div>) : <p className="post-text">{versions[0]?.[0] ?? post.text}</p>}
        {post.targets.some((t) => t.marked !== null) && <p className="help">On {[...new Set(post.targets.filter((t) => t.marked !== null).map((t) => t.networkName))].join(", ")}, the link to your website has a mark. Your visitor counter shows it as “post-{post.id}”.</p>}
        {files.length > 0 && <div className="thumbs">{files.map((list) => { const { m, item } = list[0]!; const shaped = files.some((l) => l !== list && l[0]!.m.id === m.id); return <figure key={item.id}><MediaThumb item={item} play />{list.length < post.targets.length && <figcaption>{shaped ? `${shape(shapeOf(item)).name} for` : "For"} {list.map((x) => x.t.networkName).join(", ")}</figcaption>}</figure>; })}</div>}
        {shown.filter((t) => t.title !== null || t.cover || t.paper || Object.keys(t.settled).length > 0).map((t) => (
          <details key={t.id}><summary>Settings on {t.networkName}</summary>
            <div className="stack">
              {t.title !== null && <p className="post-title">{t.title}</p>}
              {(t.cover || t.paper) && <FilesThere post={{ media: [] }} target={t} />}
              <OptionLines target={t} has={hasOf(filesFor(post, t))} />
            </div>
          </details>
        ))}
      </section>
      <PostActions post={post} onChange={onChange} onDeleted={() => go("/posts", { force: true })} />
    </>
  );
}

function Editor({ post, start, onSaved }: { post: Post | null; start: Draft; onSaved: (p: Post) => void }) {
  const { accounts, networkById, settings, connections, reload } = useApp();
  const [draft, setDraft] = useState(start);
  const [picking, setPicking] = useState(false);
  const [approving, setApproving] = useState<Post | null>(null);
  const [saving, runSave] = useAction();
  const [uploading, runUpload] = useAction();
  const [step, setStep] = useState("");
  const [choosing, setChoosing] = useState(false);
  const stopping = useStop();
  const [writing, runWrite] = useAction();
  const [filling, runFill] = useAction();
  const [drawing, setDrawing] = useState<MediaItem | "new" | null>(null);
  const { data: studio } = useStudio();
  // The page Competitors brings the idea for a new post along.
  const [brief, setBrief] = useState(() => (post === null ? ((history.state as { brief?: string } | null)?.brief ?? "") : ""));
  const [tab, setTab] = useState<string>("main");
  /** The channel for which a cover is made, and the video or picture that gets another shape. */
  const [covering, setCovering] = useState<string | null>(null);
  const [shaping, setShaping] = useState<{ item: MediaItem; to: Shape; key: string | null } | null>(null);
  const [papers, setPapers] = useState(() => new Map((post?.targets ?? []).flatMap((t) => (t.paper ? [[t.paper.id, t.paper.name] as const] : []))));
  const [opening, setOpening] = useState(false);
  /** The picture series: a new one, or a slide of the one that is changed. What was left in its window stays until the page is left. */
  const [sliding, setSliding] = useState<{ open: number | null } | null>(null);
  const [slideWork, setSlideWork] = useState<SeriesWork | null>(null);
  const stopWriting = useRef<AbortController | null>(null);
  const toast = useToast();
  const dirty = JSON.stringify(draft) !== JSON.stringify(start) || (post === null && draft.text !== "");
  useUnsaved(dirty || uploading);
  useEffect(() => () => stopWriting.current?.abort(), []);
  const change = (part: Partial<Draft>) => setDraft((d) => ({ ...d, ...part }));
  const accountById = useMemo(() => new Map(accounts.map((a) => [a.id, a])), [accounts]);
  const nameOf = (t: Choice) => {
    const full = networkById.get(t.network)?.name ?? t.network;
    // “YouTube” says enough, unless both kinds of LinkedIn are in the post.
    const short = (n: string) => n.replace(/ \(.*\)$/, "");
    const name = draft.targets.some((x) => x.network !== t.network && short(networkById.get(x.network)?.name ?? "") === short(full)) ? full : short(full);
    // Two accounts on the same network need more than its name.
    return t.accountId !== null && draft.targets.filter((x) => x.network === t.network && x.accountId !== null).length > 1 ? `${name} (${accountById.get(t.accountId)?.label.trim()})` : name;
  };
  const published = post?.targets.filter((t) => LOCKED.includes(t.status) && t.status !== "removed") ?? [];

  /** Everything about one channel: its settings, what is wrong and what could be better. */
  const views = draft.targets.map((t) => {
    const account = t.accountId === null ? null : (accountById.get(t.accountId) ?? null);
    const name = nameOf(t);
    const files = filesFor(draft, t), has = hasOf(files);
    const settled = account ? settleOptions(t.network, account.usual, t.options, has) : {};
    const by: Checked["by"] = t.accountId === null ? "hand" : "app";
    const view = { t, key: keyOf(t), name, account, settled, files, has, film: files.find(isFilm) ?? null, by, titled: usesTitle(t, accounts, networkById) };
    if (by === "app" && !account) return { ...view, problems: [`${name}: the account was disconnected.`], hints: [] as Hint[] };
    const wrong = account && formProblem(t.network, t.options ?? null);
    const seen = account && !wrong ? judge(name, account, settled, files, { title: t.title ?? draft.title, text: t.text ?? draft.text }, { now: Date.now(), timezone: settings.timezone }) : { problems: wrong ? [`${name}: ${wrong}`] : [], hints: [] };
    // Without an AI there is nothing to press.
    return { ...view, problems: seen.problems, hints: connections.length ? seen.hints : seen.hints.map((h) => (h.fix?.do === "ai" ? { say: h.say } : h)) };
  });
  const problems = views.flatMap((v) => v.problems);
  /** The work may take a while, so the newest draft is changed. */
  const edit = (key: string, make: (t: Choice) => Partial<Choice>) => setDraft((d) => ({ ...d, targets: d.targets.map((t) => (keyOf(t) === key ? { ...t, ...make(t) } : t)) }));
  const setOptions = (key: string, patch: Patch) => edit(key, (t) => ({ options: patched(t.options ?? null, patch) }));

  /** The server wants the numbers of the files only. */
  const sent = (list: Choice[]) => list.map(({ media, ...t }) => ({ ...t, mediaIds: media ? media.map((m) => m.id) : null }));
  const body = () => ({ title: draft.title, campaign: draft.campaign, text: draft.text, mediaIds: draft.media.map((m) => m.id), targets: sent(draft.targets), scheduledLocal: draft.scheduledLocal });
  const save = (then: "stay" | "approve") =>
    runSave(async () => {
      const saved = post ? await api.put<Post>(`/posts/${post.id}`, { ...body(), submit: then === "approve" }) : await api.post<Post>("/posts", { ...body(), submit: then === "approve" });
      if (then === "approve") setApproving(saved);
      else {
        toast("Saved.");
        if (post) onSaved(saved);
        else go(`/posts/${saved.id}`, { replace: true, force: true });
      }
    });
  /** The video needs a post to belong to, so what is written here is saved first. */
  const toVideo = () => void runSave(async () => {
    const saved = post && !dirty ? post : post ? await api.put<Post>(`/posts/${post.id}`, { ...body(), submit: false }) : await api.post<Post>("/posts", { ...body(), submit: false });
    const v = await api.post<Video>("/videos", { post: saved.id });
    if (!post) go(`/posts/${saved.id}`, { replace: true, force: true });
    go(`/videos/${v.id}`, { force: true });
  });
  const closeApproval = (saved: Post) => {
    setApproving(null);
    if (post) onSaved(saved);
    else go(`/posts/${saved.id}`, { replace: true, force: true });
  };

  /** The files of all channels ("main"), or of one channel alone. */
  const setFiles = (key: string, make: (old: MediaItem[]) => MediaItem[]) => (key === "main" ? setDraft((d) => ({ ...d, media: make(d.media) })) : setDraft((d) => ({ ...d, targets: d.targets.map((t) => (keyOf(t) === key ? { ...t, media: make(filesFor(d, t)) } : t)) })));
  const into = (item: MediaItem) => (old: MediaItem[]) => (old.some((x) => x.id === item.id) ? old : [...old, item]);

  /** Files go in as they are. From a video that networks would refuse, this computer makes one that they take. */
  const attach = (work: (put: (m: MediaItem, say?: (what: string) => void) => Promise<void>) => Promise<void>) => void runUpload(async () => {
    // The owner may look at another channel meanwhile.
    const place = tab;
    const stop = stopping();
    try {
      await work(async (m, say = setStep) => {
        setFiles(place, into(await readyForPost(m, say, stop)));
      });
    } catch (e) {
      if (!stop.aborted) throw e;
    } finally {
      setStep("");
    }
  });
  const upload = (files: FileList | null) => attach((put) => addFiles(files, setStep, true, put));
  /** The slides stand where the old ones stood, else after what is there. */
  const putSlides = (slides: MediaItem[]) => setFiles(tab, (old) => {
    const at = old.findIndex((m) => m.series), rest = old.filter((m) => !m.series);
    return at < 0 ? [...rest, ...slides] : [...rest.slice(0, at), ...slides, ...rest.slice(at)];
  });
  const view = views.find((v) => v.key === tab) ?? null;
  const current = view?.t ?? null;
  /** The files on the screen, and the channels that get them. */
  const files = view ? view.files : draft.media;
  const own = !!current?.media;
  const apart = views.filter((v) => v.t.media);
  const takers = view && own ? [view] : views.filter((v) => !v.t.media);
  const oldSlide = files.find((m) => m.series) ?? null;
  const networks = [...new Set(takers.map((v) => spotOf(v.t.network, v.settled)))];
  const strictOf = (list: typeof views) => [...new Set(list.filter((v) => v.by === "app").map((v) => spotOf(v.t.network, v.settled)))];
  const automatic = strictOf(takers);
  /** The work took a while, so the newest draft is changed, not the one from when it started. */
  const everywhere = (make: (m: MediaItem) => MediaItem) => setDraft((d) => ({ ...d, media: d.media.map(make), targets: d.targets.map((t) => (t.media ? { ...t, media: t.media.map(make) } : t)) }));
  const swap = (old: MediaItem, next: MediaItem) => everywhere((m) => (m.id === old.id ? next : m));
  /** Which channel gets which version of a video. */
  const usesOf = (m: MediaItem) => views.filter((v) => v.files.some((x) => x.id === m.id)).map((v) => ({ name: v.name, item: pictureFor(v.t.network, m, v.settled).id }));
  // One cover can be made for several channels, but only from the same video.
  const film = (views.find((v) => v.key === covering) ?? view)?.film ?? null;
  const covers: CoverPlace[] = views.filter((v) => v.film?.id === film?.id).flatMap((v) => {
    const f = v.account ? fieldsFor(v.t.network, v.settled, v.has).find((x) => x.type === "cover" || x.type === "moment") : undefined;
    return f ? [{ key: v.key, name: v.name, moment: f.type === "moment", shape: v.t.network === "wordpress" || !film ? "wide" as const : shapeOf(pictureFor(v.t.network, film, v.settled)) }] : [];
  });
  const fix = (key: string, f: NonNullable<Hint["fix"]>) => {
    const there = views.find((v) => v.key === key);
    if (f.do === "post") return setOptions(key, { as: "post" });
    if (f.do === "cover") return setCovering(key);
    if (f.do === "ai") return void fill(views.filter((v) => v.key === key || v.hints.some((h) => h.fix?.do === "ai")).map((v) => v.key));
    if (f.do === "fit") return void runUpload(async () => {
      for (const m of there?.files ?? []) {
        const strict = refuse(strictOf(views.filter((v) => v.files.some((x) => x.id === m.id))), m);
        if (strict.length) swap(m, await fitPicture(m, strict));
      }
      toast("Done. The picture fits now.");
    });
    const item = there?.film ?? there?.files[0];
    if (!item) return;
    if (isFilm(item)) return setShaping({ item, to: f.shape ?? "story", key });
    void runUpload(async () => { swap(item, await fitShape(item, f.shape ?? "story")); toast("The upright version is ready. Nothing was cut off."); });
  };
  const describe = (item: MediaItem, alt: string) => {
    everywhere((m) => (m.id === item.id ? { ...m, alt, versions: m.versions.map((v) => ({ ...v, alt })) } : m));
    void runUpload(() => api.put(`/media/${item.id}`, { alt }));
  };

  const write = () =>
    runWrite(async () => {
      stopWriting.current = new AbortController();
      try {
        const result = await api.post<{ title: string; text: string; versions: Version[] }>(
          "/write", { brief, targets: sent(draft.targets), mediaIds: draft.media.map((m) => m.id), ...(draft.text.trim() && { current: { title: draft.title, text: draft.text } }) }, stopWriting.current.signal,
        );
        setDraft((d) => ({ ...d, title: result.title || d.title, text: result.text, targets: takeOver(d.targets, result.versions) }));
        setBrief("");
        toast("Written. Please read it before you approve it.");
      } catch (e) {
        if (!stopWriting.current.signal.aborted) throw e;
      }
    });

  /** The AI adds tags, titles and the like to texts that are finished. What stands there already stays. */
  const fill = (keys: string[]) =>
    runFill(async () => {
      stopWriting.current = new AbortController();
      try {
        const { versions } = await api.post<{ versions: Omit<Version, "text">[] }>(
          "/write/settings", { title: draft.title, text: draft.text, targets: sent(draft.targets.filter((t) => keys.includes(keyOf(t)))), mediaIds: draft.media.map((m) => m.id) }, stopWriting.current.signal,
        );
        setDraft((d) => ({ ...d, targets: d.targets.map((t) => {
          const v = keys.includes(keyOf(t)) ? versions.find((x) => x.network === t.network) : undefined;
          return v ? { ...t, title: t.title ?? (d.title.trim() ? null : v.title), options: filledIn(accountById.get(t.accountId ?? 0)?.usual ?? {}, t.options, v.options) } : t;
        }) }));
        toast(versions.length ? "Filled in. Please read it before you approve it." : "The AI had no suggestion this time. Try again, or fill it in yourself.", !versions.length);
      } catch (e) {
        if (!stopWriting.current.signal.aborted) throw e;
      }
    });

  const setText = (text: string) => (current ? edit(tab, () => ({ text })) : change({ text }));
  const shown = current ? (current.text ?? draft.text) : draft.text;
  const fields = view?.account ? fieldsFor(view.t.network, view.settled, view.has) : [];
  /** Is there something that the AI could still add on this channel? */
  const open = !!view?.account && connections.length > 0 && (unfilled(view.t.network, view.settled, view.has).length > 0 || (view.titled && !(view.t.title ?? draft.title).trim()));
  const asUsual = view?.account ? newUsual(view.account, view.t.options ?? null) : {};
  const keepUsual = () => void runSave(async () => {
    await api.put(`/accounts/${view!.account!.id}/usual`, { ...view!.account!.usual, ...asUsual });
    await reload();
    toast(`New posts on ${view!.name} start with these settings now.`);
  });
  const withTitle = [...new Set(views.filter((v) => v.titled).map((v) => v.name))];
  const mark = (v: (typeof views)[number]) => (v.problems.length ? "bad" : v.hints.some((h) => h.fix) ? "advice" : "");

  return (
    <>
      <div className="page-head"><Title help="write" apart>{post ? "Edit post" : "New post"}</Title>{post && <StatusBadge status={post.status} />}</div>
      {published.length > 0 && <Notice title="Part of this post is already online">{published.map((t) => t.networkName).join(", ")} will not change. Your edits apply to the other channels only.</Notice>}
      <div className="editor">
        <div className="editor-main">
          <section className="card" aria-labelledby="channels">
            <div className="row between"><h2 id="channels">Channels</h2><Button onClick={() => setPicking(true)}>Choose channels</Button></div>
            {draft.targets.length === 0 ? <p className="muted">Choose where this post should appear.</p> : (
              <p className="chips">
                {draft.targets.map((t) => (
                  <span key={keyOf(t)} className="chip">{nameOf(t)}{t.accountId !== null ? <span className="muted"> {accountById.get(t.accountId)?.label}</span> : <span className="muted"> by hand</span>}
                    <button type="button" className="plain" aria-label={`Remove ${nameOf(t)}`} onClick={() => { change({ targets: draft.targets.filter((x) => x !== t) }); setTab("main"); }}>×</button>
                  </span>
                ))}
              </p>
            )}
          </section>

          <section className="card ai" aria-labelledby="ai">
            <h2 id="ai">Write with AI</h2>
            {!connections.length ? <p>Add an AI model in <Link to="/settings">Settings</Link> to use this. You can also write the post yourself below.</p> : (
              <form onSubmit={(e) => { e.preventDefault(); void write(); }}>
                <Field label={draft.text.trim() ? "What should change?" : "What is the post about?"} help={draft.targets.length ? "You get a text for each channel you chose, with the title, the tags and the like where a channel has them." : "Choose channels first to get a version for each of them."}>
                  {(p) => <textarea {...p} rows={2} value={brief} onChange={(e) => setBrief(e.target.value)} placeholder={draft.text.trim() ? "Make it shorter and mention free delivery" : "New winter menu starts Friday, soups from 6 euro"} />}
                </Field>
                <div className="actions start">
                  <Button kind="primary" type="submit" busy={writing} disabled={brief.trim().length < 3}>{writing ? "Writing" : draft.text.trim() ? "Rewrite" : "Write"}</Button>
                  {writing && <Button onClick={() => stopWriting.current?.abort()}>Cancel</Button>}
                </div>
              </form>
            )}
          </section>

          {views.length > 0 && (
            <div className="tabs channel-tabs" role="tablist" aria-label="Channels of this post">
              <button type="button" role="tab" aria-selected={!view} onClick={() => setTab("main")}>All channels</button>
              {views.map((v) => <button type="button" key={v.key} role="tab" aria-selected={view === v} onClick={() => setTab(v.key)}>{v.name}{mark(v) && <span className={`own ${mark(v)}`} title={mark(v) === "bad" ? "Not ready" : "There is a tip"} aria-label={mark(v) === "bad" ? ", not ready" : ", with a tip"} />}</button>)}
            </div>
          )}

          <section className="card" aria-labelledby="text">
            <h2 id="text">{view ? `Text on ${view.name}` : "Text"}</h2>
            {!view && <Field label="Title" help={withTitle.length ? `Shown on ${withTitle.join(", ")}.` : "YouTube, Pinterest, emails and websites show it. The other networks have no title."}>{(p) => <input {...p} value={draft.title} maxLength={300} onChange={(e) => change({ title: e.target.value })} />}</Field>}
            {view?.titled && <Field label="Title" help={view.t.title == null ? "Uses the title of the post. Start typing to give this channel its own." : undefined}>{(p) => <input {...p} value={view.t.title ?? draft.title} maxLength={300} onChange={(e) => edit(tab, () => ({ title: e.target.value }))} />}</Field>}
            {view?.settled.as === "story" && <Notice>A story goes out without a text. What you write here is used only when you choose a normal post again.</Notice>}
            <Field label={current ? `Text for ${nameOf(current)}` : "Main text"} help={current ? (current.text === null ? "Uses the main text. Start typing to give this channel its own version." : undefined) : draft.targets.length ? "Used by every channel that has no version of its own." : undefined}>
              {(p) => <textarea {...p} rows={10} value={shown} onChange={(e) => setText(e.target.value)} />}
            </Field>
            <div className="row between">
              <Counter text={shown} network={current ? networkById.get(current.network) : undefined} account={current?.accountId != null ? accountById.get(current.accountId) : undefined} hasMedia={files.length > 0} />
              {connections.length > 0 && shown.trim().length >= 20 && <Button kind="quiet" onClick={() => setOpening(true)}>Other opening lines</Button>}
              {current && (current.text !== null || current.title != null) && <Button kind="quiet" onClick={() => edit(tab, () => ({ text: null, title: null }))}>{view!.titled ? "Use the main title and text" : "Use the main text"}</Button>}
            </div>
            <ReadingCheck text={shown} />
          </section>

          {view && (
            <section className="card" aria-labelledby="own">
              <div className="row between"><h2 id="own">Settings on {view.name}</h2>{Object.keys(asUsual).length > 0 && <Button kind="quiet" busy={saving} onClick={keepUsual}>Use these for every new post</Button>}</div>
              {view.by === "hand" ? <p className="muted">You publish on {view.name} yourself. You choose its settings, such as the cover or who can see the post, when you publish there.</p>
                : !view.account ? <p className="muted">Connect the channel again to see its settings.</p>
                : !fields.length ? <p className="muted">{view.name} has no settings for this kind of post.</p>
                : <OptionFields key={view.key} network={view.t.network} account={view.account} settled={view.settled} has={view.has} own={view.t.options ?? null} set={(patch) => setOptions(view.key, patch)} special={{
                  film: film ?? null,
                  cover: () => setCovering(view.key),
                  shape: (to) => { if (film && ![film, ...film.versions].some((m) => shapeOf(m) === to)) setShaping({ item: film, to, key: view.key }); },
                  paper: (m) => { if (m) setPapers((old) => new Map(old).set(m.id, m.name)); setOptions(view.key, { paper: m?.id }); },
                  paperName: papers.get(Number(view.settled.paper)) ?? null,
                }} />}
              {open && <div className="actions start"><Button busy={filling} onClick={() => void fill([view.key])}>{filling ? "Filling in" : "Let the AI fill in what is missing"}</Button></div>}
            </section>
          )}

          {view && !own && !view.settled.paper && (
            <section className="card" aria-labelledby="goes">
              <h2 id="goes">What {view.name} gets</h2>
              {!files.length ? <p className="muted">No pictures and no video yet.</p> : <div className="thumbs whole">{(view.settled.as === "story" ? files.slice(0, 1) : files).map((m) => { const item = pictureFor(view.t.network, m, view.settled); return <figure key={m.id}><MediaThumb item={item} play /><figcaption>{item.width ? (isFilm(item) ? shapeName(shapeOf(item)) : shape(shapeOf(item)).name) : item.name}</figcaption></figure>; })}</div>}
              <p className="help">These are the files of “All channels”. {view.name} can also get its own pictures or video.</p>
              <div className="actions start"><Button disabled={uploading} onClick={() => setFiles(view.key, (old) => old)}>Use other files for {view.name}</Button></div>
            </section>
          )}

          {(!view || (own && !view.settled.paper)) && <section className="card" aria-labelledby="media">
            <div className="row between"><h2 id="media">{view ? `Pictures and video only for ${view.name}` : "Pictures and video"}</h2>{view && <Button kind="quiet" disabled={uploading} onClick={() => edit(view.key, () => ({ media: null }))}>Use the files of all channels</Button>}</div>
            {view && <p className="help">What you add, change or remove here counts only for {view.name}. The other channels keep their files.</p>}
            {view?.settled.as === "story" && files.length > 1 && <p className="help">A story takes only the first file.</p>}
            {!view && apart.length > 0 && <p className="help">{apart.map((v) => v.name).join(", ")} {apart.length === 1 ? "has its own files. Open its tab" : "have their own files. Open their tabs"} to change them.</p>}
            {files.length > 0 && (
              <ul className="media-list">
                {files.map((m) => (
                  <li key={m.id}>
                    <MediaThumb item={m} />
                    <div className="grow">
                      <span className="muted">{m.name}, {showSize(m.size)}</span>
                      <input aria-label={`Description of ${m.name}`} placeholder="Describe it for people who cannot see it" defaultValue={m.alt} maxLength={1500} onBlur={(e) => e.target.value !== m.alt && describe(m, e.target.value)} />
                      <FitPicture item={m} networks={automatic} onChange={(next) => swap(m, next)} />
                      {!m.series && <ShapesInPost item={m} networks={networks} setup={studio?.setup ?? null} onChange={(next) => swap(m, next)} />}
                      <FilmShapes item={m} uses={usesOf(m)} onOpen={(to) => setShaping({ item: m, to, key: null })} />
                    </div>
                    <div className="media-do">
                      <EditButton item={m} kind="quiet" disabled={uploading} onSaved={() => undefined} onAi={() => setDrawing(m)} onSeries={() => setSliding({ open: m.id })} use={{ label: "Put it in the post", take: (next) => swap(m, next) }} />
                      {!m.series && studio?.setup && /^image\/(jpeg|png|webp)$/.test(m.mime) && <Button kind="quiet" aria-label={`Change ${m.name} with AI`} onClick={() => setDrawing(m)}>Change with AI</Button>}
                      <Button kind="quiet" aria-label={`Remove ${m.name}`} onClick={() => setFiles(tab, (old) => old.filter((x) => x.id !== m.id))}>Remove</Button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
            <div className="actions start">
              <UploadButton busy={uploading} step={step} accept={POST_FILES} onFiles={upload}>Add files</UploadButton>
              <Button disabled={uploading} onClick={() => setChoosing(true)}>Choose from my files</Button>
              <Button onClick={() => setDrawing("new")}>Make a picture with AI</Button>
              <Button disabled={uploading} onClick={() => setSliding({ open: oldSlide?.id ?? null })}>{oldSlide ? "Change the picture series" : "Make a picture series"}</Button>
              {!view && <Button busy={saving} disabled={writing || uploading || !(draft.text.trim() || draft.title.trim() || draft.media.length)} onClick={toVideo}>Make a video</Button>}
            </div>
            {!view && <p className="help">Pictures as JPG, PNG, GIF or WebP up to 50 MB, videos as MP4 or MOV up to 300 MB. Your files are also kept on the pages Pictures and Videos. “Make a picture series” puts your text on several pictures to swipe through. “Make a video” turns this post and its pictures into a short video.</p>}
          </section>}
        </div>

        <aside className="editor-side">
          <section className="card" aria-labelledby="when">
            <h2 id="when">When</h2>
            <label className="choice"><input type="radio" name="when" checked={draft.scheduledLocal === null} onChange={() => change({ scheduledLocal: null })} /> As soon as I approve it</label>
            <label className="choice"><input type="radio" name="when" checked={draft.scheduledLocal !== null} onChange={() => change({ scheduledLocal: `${utcToLocal(Date.now() + 86_400_000, settings.timezone).slice(0, 10)}T09:00` })} /> At a planned time</label>
            {draft.scheduledLocal !== null && <Field label="Date and time" help={settings.timezone.replaceAll("_", " ")}>{(p) => <input {...p} type="datetime-local" value={draft.scheduledLocal!} onChange={(e) => e.target.value && change({ scheduledLocal: e.target.value.slice(0, 16) })} />}</Field>}
            <NextFreeButton targets={draft.targets} post={post?.id ?? null} current={draft.scheduledLocal} nameOf={nameOf} onPick={(scheduledLocal) => change({ scheduledLocal })} />
            <Field label="Campaign (optional)">{(p) => <input {...p} value={draft.campaign} maxLength={200} onChange={(e) => change({ campaign: e.target.value })} placeholder="Winter menu" />}</Field>
          </section>
          {views.length > 0 && (
            <section className="card" aria-labelledby="ready">
              <h2 id="ready">Ready for each channel?</h2>
              <ChannelChecks list={views} current={tab} onOpen={setTab} onFix={fix} />
            </section>
          )}
          <div className="actions column">
            <Button kind="primary" busy={saving} disabled={!draft.targets.length || problems.length > 0 || writing || uploading} onClick={() => void save("approve")}>Review and approve</Button>
            <Button busy={saving} disabled={writing || uploading} onClick={() => void save("stay")}>Save draft</Button>
            {post && <ConfirmButton question="Delete this post? This cannot be undone." confirm="Delete" onConfirm={() => void runSave(async () => { await api.delete(`/posts/${post.id}`); go("/posts", { force: true }); })}>Delete</ConfirmButton>}
          </div>
        </aside>
      </div>
      {opening && <OpeningsDialog text={shown} network={current?.network ?? null} onClose={() => setOpening(false)} onUse={(o) => { setText(withOpening(shown, o)); setOpening(false); }} />}
      {sliding && <SeriesDialog post={{ title: draft.title, text: draft.text }} networks={networks} open={sliding.open} kept={slideWork} canWrite={connections.length > 0}
        fewer={takers.flatMap((v) => (v.account && v.account.limits.media < 8 && v.account.limits.mediaTypes.includes("image/jpeg") ? [{ name: v.name, most: v.account.limits.media }] : []))}
        onClose={(w) => { setSlideWork(w); setSliding(null); }} onDone={(slides) => { putSlides(slides); setSlideWork(null); setSliding(null); toast(`${slides.length} slides are in the post.`); }} />}
      {drawing && <PictureDialog networks={networks} post={{ title: draft.title, text: draft.text }} change={drawing === "new" ? null : drawing} onClose={() => setDrawing(null)} onUse={(p) => { if (drawing === "new") setFiles(tab, into(p)); else swap(drawing, p); setDrawing(null); }} />}
      {covering && <CoverDialog film={film} title={film ? "Make a cover" : "Choose the main picture"} post={{ title: draft.title, text: draft.text }} places={covers} first={covering} onClose={() => setCovering(null)} onDone={({ keys, cover, at }) => {
        for (const p of covers) if (keys.includes(p.key)) { if (p.moment) { if (at !== null) setOptions(p.key, { coverAt: Math.round(at * 10) / 10 }); } else if (cover) setOptions(p.key, { cover: cover.id }); }
        setCovering(null);
      }} />}
      {shaping && <FilmShapeDialog item={shaping.item} to={shaping.to} onClose={() => setShaping(null)} onDone={(next, made) => {
        swap(shaping.item, next);
        // A channel that asked for another shape before gets the one that was made for it.
        const from = views.find((v) => v.key === shaping.key);
        if (from?.settled.shape && from.settled.shape !== made) setOptions(from.key, { shape: made });
        setShaping(null);
      }} />}
      {choosing && <PicturePicker use="post" without={files.map((m) => m.id)} onClose={() => setChoosing(false)} onUse={(list) => { setChoosing(false); attach(async (put) => { for (const m of list) await put(m); }); }} />}
      {picking && <ChannelPicker chosen={draft.targets} onClose={() => setPicking(false)} onChange={(targets) => { change({ targets }); setTab("main"); }} />}
      {approving && <ApproveDialog post={approving} onClose={() => closeApproval(approving)} onDone={closeApproval} />}
    </>
  );
}

export function ChannelPicker({ chosen, onChange, onClose }: { chosen: Choice[]; onChange: (list: Choice[]) => void; onClose: () => void }) {
  const { accounts, networks, networkById, settings } = useApp();
  const [search, setSearch] = useState(EVERYTHING);
  const by = search.sort;
  const has = (t: { network: string; accountId: number | null }) => chosen.some((c) => keyOf(c) === keyOf(t));
  const toggle = (t: { network: string; accountId: number | null }) => onChange(has(t) ? chosen.filter((c) => keyOf(c) !== keyOf(t)) : [...chosen, { ...t, text: null }]);
  const assisted = networks.filter((n) => n.compose && !n.notPosts && (!n.restricted || settings.allowRestricted));
  const groups = (found: typeof assisted) => arrange(found, by).flatMap((g) => parts(g.list, by)?.map((p) => ({ title: `${g.title}: ${p.title}`, list: p.list, divided: true })) ?? [{ ...g, divided: false }]);
  return (
    <Dialog title="Choose channels" onClose={onClose} wide>
      <h3>Automatic</h3>
      {!accounts.length && <p className="muted">No accounts are connected yet. <Link to="/channels">Connect one</Link></p>}
      <div className="choices">{accounts.map((a) => <label key={a.id} className="choice"><input type="checkbox" checked={has({ network: a.network, accountId: a.id })} onChange={() => toggle({ network: a.network, accountId: a.id })} /> <span>{networkById.get(a.network)?.name ?? a.network} <span className="muted">{a.label}</span></span></label>)}</div>
      <h3>By hand</h3>
      <p className="muted">The app prepares everything and opens the network. You press Publish there.</p>
      <NetworkFinder networks={assisted} search={search} change={(next) => setSearch((old) => ({ ...old, ...next }))}>{(found) => groups(found).map(({ title, list, divided }) => (
        <fieldset key={title} className="choices"><legend>{title}</legend>
          {list.map((n) => <label key={n.id} className="choice"><input type="checkbox" checked={has({ network: n.id, accountId: null })} onChange={() => toggle({ network: n.id, accountId: null })} /> <span>{n.name} <span className="muted">{beside(n, by, divided)}</span></span></label>)}
        </fieldset>
      ))}</NetworkFinder>
      <div className="actions sticky"><span className="muted">{chosen.length} chosen</span><Button kind="primary" onClick={onClose}>Done</Button></div>
    </Dialog>
  );
}
