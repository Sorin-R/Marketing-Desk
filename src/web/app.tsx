import { createContext, type ReactNode, useCallback, useContext, useEffect, useState, useSyncExternalStore } from "react";
import type { InboxCount } from "../shared/inbox.ts";
import type { Network } from "../shared/networks.ts";
import type { ToolSummary } from "../shared/tools.ts";
import type { Account, BusinessView, Connection, ConnectorInfo, Usage } from "../shared/types.ts";
import type { PlaceName } from "../shared/move.ts";
import { api, errorText, whenSignedOut } from "./api.ts";
import { Gone, Switcher } from "./businesses.tsx";
import type { Watch } from "../shared/watch.ts";
import { Command, Core, Doing, isMac, useWatch } from "./agent.tsx";
import { AppearanceDialog } from "./appearance.tsx";
import { here, remember, settle } from "./here.ts";
import { Icon, type IconName } from "./icons.tsx";
import { Elsewhere } from "./move.tsx";
import { Link, usePath } from "./router.tsx";
import { Button, Dialog, Loading, Notice, Safety, useAction, useToast } from "./ui.tsx";
import { Business } from "./pages/Business.tsx";
import { Calendar } from "./pages/Calendar.tsx";
import { Channels } from "./pages/Channels.tsx";
import { Chat } from "./pages/Chat.tsx";
import { Competitors, OneCompetitor } from "./pages/Competitors.tsx";
import { Contacts } from "./pages/Contacts.tsx";
import { Help } from "./pages/Help.tsx";
import { Home } from "./pages/Home.tsx";
import { Inbox } from "./pages/Inbox.tsx";
import { Pictures } from "./pages/Pictures.tsx";
import { Ideas } from "./pages/Ideas.tsx";
import { WeeklyPlan } from "./pages/Plan.tsx";
import { PostPage } from "./pages/PostPage.tsx";
import { Metrics } from "./pages/Metrics.tsx";
import { Posts } from "./pages/Posts.tsx";
import { Reports } from "./pages/Reports.tsx";
import { Settings } from "./pages/Settings.tsx";
import { ToolPage } from "./pages/ToolPage.tsx";
import { FilmPage } from "./pages/FilmPage.tsx";
import { VideoPage } from "./pages/VideoPage.tsx";
import { Videos } from "./pages/Videos.tsx";
import { type ToolList, Tools } from "./pages/Tools.tsx";
import { SignIn, Welcome } from "./pages/Welcome.tsx";
import { NewVersion } from "./update.tsx";

export interface AppState {
  app: string; version: string; mode: "computer" | "server"; needsSetup: boolean; needsCode: boolean; user: string | null; secure: boolean;
  /** Where the work is done. Only for the owner. */
  place?: PlaceName | "moving";
  /** Only for the owner. There is always at least one. */
  businesses?: BusinessView[];
}
export interface AppSettings {
  timezone: string; paused: boolean; lateMinutes: number; allowRestricted: boolean; checkFacts: boolean; roles: Partial<Record<"default" | "chat" | "writing" | "checking" | "learning", number>>; dataDir: string; voice?: string;
}
interface Shared {
  state: AppState;
  settings: AppSettings;
  networks: Network[];
  networkById: Map<string, Network>;
  connectors: ConnectorInfo[];
  accounts: Account[];
  connections: Connection[];
  /** What each business used of the AI models this month. */
  used: Usage[];
  businesses: BusinessView[];
  /** The name of the business on the screen. */
  business: string;
  tools: ToolSummary[];
  /** Comments that wait for an answer. */
  inbox: InboxCount;
  countInbox: () => Promise<void>;
  /** What the app is doing right now. null until the first answer. */
  watch: Watch | null;
  lookAgain: () => void;
  reload: () => Promise<void>;
  saveSettings: (change: Partial<AppSettings>) => Promise<void>;
}
const AppContext = createContext<Shared | null>(null);
export const useApp = () => useContext(AppContext)!;

export function App() {
  const [state, setState] = useState<AppState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    try {
      const s = await api.get<AppState>("/state");
      settle(s.businesses ?? []);
      document.title = s.app;
      setState(s);
      setError(null);
    } catch (e) {
      setError(errorText(e));
    }
  }, []);
  useEffect(() => {
    whenSignedOut(() => void load());
    void load();
  }, [load]);
  if (!state) return <main className="gate"><Loading error={error} />{error && <Button onClick={() => void load()}>Try again</Button>}</main>;
  if (state.needsSetup) return <Welcome state={state} done={load} />;
  if (!state.user) return <SignIn state={state} done={load} />;
  if (state.place && state.place !== "here") return <Elsewhere state={state} done={load} />;
  if (!state.businesses!.some((b) => b.id === here())) return <Gone state={state} />;
  return <Frame state={state} />;
}

const GROUPS: { title?: string; pages: [to: string, label: string, icon: IconName][] }[] = [
  { pages: [["/", "Home", "home"], ["/inbox", "Inbox", "inbox"], ["/chat", "Chat", "chat"]] },
  { title: "Publish", pages: [["/plan", "Weekly plan", "plan"], ["/ideas", "Ideas", "bulb"], ["/calendar", "Calendar", "calendar"], ["/posts", "Posts", "posts"], ["/pictures", "Pictures", "pictures"], ["/videos", "Videos", "videos"]] },
  { title: "Results", pages: [["/metrics", "Metrics", "metrics"], ["/competitors", "Competitors", "competitors"], ["/contacts", "Contacts", "contacts"]] },
  { title: "Set up", pages: [["/channels", "Channels", "channels"], ["/tools", "Tools", "tools"], ["/business", "Business", "business"], ["/settings", "Settings", "settings"], ["/help", "Help", "help"]] },
];
/** The ones at the thumb. All others are behind "More". */
const ON_PHONE = ["/", "/inbox", "/chat", "/posts"];
const isOn = (to: string, path: string) => (to === "/" ? path === "/" : path.startsWith(to));

const Waiting = ({ inbox }: { inbox: InboxCount }) => inbox.waiting > 0 && <span className="count">{inbox.waiting > 99 ? "99+" : inbox.waiting}<span className="sr"> waiting for an answer</span></span>;

function Pages({ path, inbox, tools }: { path: string; inbox: InboxCount; tools: ToolSummary[] }) {
  return (
    <div className="pages">
      {GROUPS.map((g) => (
        <div key={g.title ?? ""}>
          {g.title && <h2>{g.title}</h2>}
          <ul>
            {g.pages.map(([to, label, icon]) => (
              <li key={to}>
                <Link to={to} title={label} aria-current={isOn(to, path) ? "page" : undefined}><Icon name={icon} /><span>{label}</span>{to === "/inbox" && <Waiting inbox={inbox} />}</Link>
                {to === "/tools" && <ul className="my-tools">{tools.filter((t) => t.status === "on" && t.kind !== "connector").map((t) => <li key={t.id}><Link to={`/tools/${t.id}`} aria-current={path.split("/")[2] === t.id ? "page" : undefined}>{t.name}</Link></li>)}</ul>}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

const SLIM = "slim-menu";
const roomy = matchMedia("(min-width: 1101px)");
const useRoomy = () => useSyncExternalStore((l) => { roomy.addEventListener("change", l); return () => roomy.removeEventListener("change", l); }, () => roomy.matches);

function Frame({ state }: { state: AppState }) {
  const [shared, setShared] = useState<Omit<Shared, "state" | "reload" | "saveSettings" | "inbox" | "countInbox" | "businesses" | "business" | "watch" | "lookAgain"> | null>(null);
  const [businesses, setBusinesses] = useState(state.businesses!);
  const business = businesses.find((b) => b.id === here())?.name ?? "";
  const [inbox, setInbox] = useState<InboxCount>({ waiting: 0, buyers: 0 });
  const [error, setError] = useState<string | null>(null);
  const { path } = usePath();
  const toast = useToast();
  // Tablets have the slim menu, and there the button opens the whole one. On larger screens it is a choice.
  const large = useRoomy();
  const [narrow, setNarrow] = useState(() => localStorage.getItem(SLIM) === "1");
  const [open, setOpen] = useState<"menu" | "look" | "command" | null>(null);
  const [watch, lookAgain] = useWatch();
  const toggle = () => { if (!large) return setOpen("menu"); localStorage.setItem(SLIM, narrow ? "0" : "1"); setNarrow(!narrow); };
  useEffect(() => setOpen(null), [path]);
  useEffect(() => {
    const keys = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== "k" || !(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey) return;
      e.preventDefault();
      if (!document.querySelector("dialog[open]")) setOpen("command");
    };
    addEventListener("keydown", keys);
    return () => removeEventListener("keydown", keys);
  }, []);
  const reload = useCallback(async () => {
    try {
      const [n, accounts, settings, llm, tools, all] = await Promise.all([
        api.get<{ networks: Network[]; connectors: ConnectorInfo[] }>("/networks"), api.get<Account[]>("/accounts"), api.get<AppSettings>("/settings"), api.get<{ connections: Connection[]; used: Usage[] }>("/llm/connections"), api.get<ToolList>("/tools"), api.get<BusinessView[]>("/businesses"),
      ]);
      setShared({ networks: n.networks, networkById: new Map(n.networks.map((x) => [x.id, x])), connectors: n.connectors, accounts, settings, connections: llm.connections, used: llm.used, tools: tools.tools });
      setBusinesses(all);
      setError(null);
    } catch (e) {
      setError(errorText(e));
    }
  }, []);
  useEffect(() => void reload(), [reload]);
  useEffect(remember, []);
  useEffect(() => void (document.title = business ? `${business} · ${state.app}` : state.app), [business, state.app]);
  // The number in the menu is only a hint, so a failed request is no reason to disturb anybody.
  const countInbox = useCallback(() => api.get<InboxCount>("/inbox/count").then((n) => setInbox((old) => (old.waiting === n.waiting && old.buyers === n.buyers ? old : n)), () => undefined), []);
  const countBusinesses = useCallback(() => void api.get<BusinessView[]>("/businesses").then(setBusinesses, () => undefined), []);
  useEffect(() => {
    void countInbox();
    const timer = setInterval(() => { void countInbox(); countBusinesses(); }, 60_000);
    return () => clearInterval(timer);
  }, [countInbox, countBusinesses]);
  const saveSettings = useCallback(async (change: Partial<AppSettings>) => {
    const settings = await api.put<AppSettings>("/settings", change);
    setShared((s) => s && { ...s, settings: { ...s.settings, ...settings } });
    if (change.paused !== undefined) toast(change.paused ? `Publishing is stopped for ${business}. Nothing goes out until you start it again.` : `Publishing is on again for ${business}.`);
  }, [toast, business]);

  const tools = shared?.tools ?? [];
  const more = !ON_PHONE.some((to) => isOn(to, path));
  return (
    <div className={`frame ${large && !narrow ? "" : "slim"}`}>
      <a className="skip" href="#content">Skip to content</a>
      <nav className="side" aria-label="Main">
        <Link to="/" className="brand"><img src="/icon.svg" alt="" width={26} height={26} /> <span>{state.app}</span></Link>
        <Switcher list={businesses} onOpen={countBusinesses} />
        <Link to="/posts/new" className="button primary new-post" title="New post"><Icon name="plus" /><span>New post</span></Link>
        <NewVersion />
        <Pages path={path} inbox={inbox} tools={tools} />
      </nav>
      <div className="sheet">
        {!shared ? <main id="content" tabIndex={-1}><Loading error={error} /></main> : (
          <AppContext value={{ state, ...shared, businesses, business, inbox, countInbox, watch, lookAgain, reload, saveSettings }}>
            <TopBar onMenu={toggle} full={large && !narrow} onLook={() => setOpen("look")} onCommand={() => setOpen("command")} path={path} switcher={<Switcher list={businesses} onOpen={countBusinesses} />} />
            <main id="content" tabIndex={-1}><Safety key={path.split("/")[1]}><Page path={path} /></Safety></main>
            {open === "command" && <Command onClose={() => setOpen(null)} />}
          </AppContext>
        )}
      </div>
      <nav className="phone-bar" aria-label="Main">
        {GROUPS.flatMap((g) => g.pages).filter(([to]) => ON_PHONE.includes(to)).map(([to, label, icon]) => <Link key={to} to={to} aria-current={isOn(to, path) ? "page" : undefined}><Icon name={icon} />{label}{to === "/inbox" && <Waiting inbox={inbox} />}</Link>)}
        <button type="button" aria-current={more ? "true" : undefined} onClick={() => setOpen("menu")}><Icon name="menu" />More</button>
      </nav>
      {open === "menu" && (
        <Dialog title={state.app} drawer onClose={() => setOpen(null)}>
          <Switcher list={businesses} onOpen={countBusinesses} />
          {/* A press on the page that is open already closes the menu too. */}
          <div onClick={(e) => { if ((e.target as HTMLElement).closest("a")) setOpen(null); }}><NewVersion /><Pages path={path} inbox={inbox} tools={tools} /></div>
          <Button onClick={() => setOpen("look")}><Icon name="look" />Appearance</Button>
        </Dialog>
      )}
      {open === "look" && <AppearanceDialog onClose={() => setOpen(null)} />}
    </div>
  );
}

/** Always visible, because stopping everything must never be hard to find. */
function TopBar({ onMenu, full, onLook, onCommand, path, switcher }: { onMenu: () => void; full: boolean; onLook: () => void; onCommand: () => void; path: string; switcher: ReactNode }) {
  const { settings, saveSettings, businesses, business, watch } = useApp();
  const [busy, run] = useAction();
  const several = businesses.length > 1;
  const { paused } = settings;
  return (
    <div className={`topbar ${paused ? "stopped" : ""}`}>
      <button type="button" className="icon-button wide-only" aria-label={full ? "Make the menu slim" : "Show the whole menu"} title={full ? "Make the menu slim" : "Show the whole menu"} onClick={onMenu}><Icon name="panel" /></button>
      <button type="button" className="ask-field wide-only" aria-keyshortcuts={isMac ? "Meta+K" : "Control+K"} onClick={onCommand}><Core /><span>Ask, or open a page</span><kbd>{isMac ? "⌘ K" : "Ctrl K"}</kbd></button>
      <div className="on-phone">{switcher}</div>
      <Doing watch={watch} path={path} />
      <div className="state">
        <span className="dot" aria-hidden />
        <span className={paused ? "" : "wide-only"}>{paused ? "Publishing is stopped" : "Publishing is on"}{several && <span className="wide-only"> for {business}</span>}</span>
        <Button kind={paused ? "primary" : "normal"} aria-label={paused ? undefined : several ? `Stop publishing for ${business}` : "Stop all publishing"} title={paused ? undefined : "No post goes out until you start again"} busy={busy} onClick={() => void run(() => saveSettings({ paused: !paused }))}>{paused ? "Start again" : <span>Stop<span className="wide-only">{several ? " publishing" : " all publishing"}</span></span>}</Button>
      </div>
      <button type="button" className="icon-button wide-only" aria-label="Appearance" title="Appearance" onClick={onLook}><Icon name="look" /></button>
      <Link to="/posts/new" className="icon-button primary on-phone" aria-label="New post"><Icon name="plus" /></Link>
    </div>
  );
}

function Page({ path }: { path: string }): ReactNode {
  if (path === "/") return <Home />;
  if (path === "/chat" || /^\/chat\/\d+$/.test(path)) return <Chat id={Number(path.split("/")[2]) || null} />;
  if (path === "/inbox") return <Inbox />;
  if (path === "/contacts") return <Contacts />;
  if (path === "/plan") return <WeeklyPlan />;
  if (path === "/ideas") return <Ideas />;
  if (path === "/calendar") return <Calendar />;
  if (path === "/pictures") return <Pictures />;
  if (path === "/videos") return <Videos />;
  const video = /^\/videos\/(\d+)$/.exec(path);
  if (video) return <VideoPage key={video[1]} id={+video[1]!} />;
  const spoken = /^\/videos\/films\/(\d+)$/.exec(path);
  if (spoken) return <FilmPage key={spoken[1]} id={+spoken[1]!} />;
  // The page had this name before it was split in two.
  if (path === "/metrics" || path === "/results") return <Metrics />;
  if (path === "/metrics/reports") return <Reports />;
  if (path === "/competitors") return <Competitors />;
  const rival = /^\/competitors\/(\d+)$/.exec(path);
  if (rival) return <OneCompetitor key={rival[1]} id={+rival[1]!} />;
  if (path === "/posts") return <Posts />;
  if (path === "/tools") return <Tools />;
  const tool = /^\/tools\/([a-z0-9-]+)(?:\/(try|manage))?$/.exec(path);
  if (tool) return <ToolPage key={tool[1]} id={tool[1]!} part={(tool[2] as "try" | "manage" | undefined) ?? "use"} />;
  if (path === "/channels") return <Channels />;
  if (path === "/business") return <Business />;
  if (path === "/settings") return <Settings />;
  if (path === "/help") return <Help />;
  if (path === "/posts/new") return <PostPage key="new" id={null} />;
  const post = /^\/posts\/(\d+)$/.exec(path);
  if (post) return <PostPage key={post[1]} id={+post[1]!} />;
  return <Notice title="This page does not exist"><Link to="/">Go to Home</Link></Notice>;
}
