import { type ButtonHTMLAttributes, Component, createContext, type ReactNode, useCallback, useContext, useEffect, useId, useRef, useState } from "react";
import type { PostStatus, TargetStatus } from "../shared/types.ts";
import { errorText } from "./api.ts";
import { Icon, type IconName } from "./icons.tsx";

/* Messages that appear at the bottom for a moment */
type Toast = { id: number; text: string; bad: boolean };
const ToastContext = createContext<(text: string, bad?: boolean) => void>(() => {});
export const useToast = () => useContext(ToastContext);

export function Toasts({ children }: { children: ReactNode }) {
  const [list, setList] = useState<Toast[]>([]);
  const next = useRef(0);
  const add = useCallback((text: string, bad = false) => {
    const id = next.current++;
    setList((l) => [...l.slice(-2), { id, text, bad }]);
    setTimeout(() => setList((l) => l.filter((t) => t.id !== id)), bad ? 9000 : 4000);
  }, []);
  return (
    <ToastContext value={add}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {list.map((t) => (
          <div key={t.id} className={`toast ${t.bad ? "bad" : ""}`}>
            <span>{t.text}</span>
            <button type="button" className="plain" aria-label="Close message" onClick={() => setList((l) => l.filter((x) => x.id !== t.id))}>×</button>
          </div>
        ))}
      </div>
    </ToastContext>
  );
}

/** Runs one action at a time, shows its error, and tells the button to wait. */
export function useAction(): [boolean, (work: () => Promise<unknown>) => Promise<boolean>] {
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const run = useCallback(
    async (work: () => Promise<unknown>) => {
      setBusy(true);
      try {
        await work();
        return true;
      } catch (e) {
        toast(errorText(e), true);
        return false;
      } finally {
        setBusy(false);
      }
    },
    [toast],
  );
  return [busy, run];
}

export function useLoad<T>(load: () => Promise<T>, deps: unknown[]): { data: T | null; error: string | null; reload: () => Promise<void>; set: (value: T) => void } {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const turn = useRef(0);
  const reload = useCallback(async () => {
    const mine = ++turn.current;
    try {
      const value = await load();
      if (mine === turn.current) {
        setData(value);
        setError(null);
      }
    } catch (e) {
      if (mine === turn.current) setError(errorText(e));
    }
  }, deps);
  useEffect(() => {
    void reload();
    return () => void turn.current++;
  }, [reload]);
  return { data, error, reload, set: setData };
}

export function Button({ kind = "normal", busy, children, className = "", ...rest }: { kind?: "primary" | "normal" | "quiet" | "danger"; busy?: boolean } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type="button" {...rest} className={`button ${kind} ${className}`} disabled={rest.disabled || busy} aria-busy={busy || undefined}>
      {busy && <span className="spinner" aria-hidden />}
      {children}
    </button>
  );
}

export function Field({ label, help, error, children, wide }: { label: string; help?: ReactNode; error?: string; wide?: boolean; children: (props: { id: string; "aria-describedby"?: string }) => ReactNode }) {
  const id = useId();
  const about = help || error ? `${id}-help` : undefined;
  return (
    <div className={`field ${wide ? "wide" : ""}`}>
      <label htmlFor={id}>{label}</label>
      {children({ id, "aria-describedby": about })}
      {(help || error) && <p id={about} className={error ? "help bad-text" : "help"}>{error ?? help}</p>}
    </div>
  );
}

/** `drawer` slides in from the side and also closes with a press beside it. A field with `data-first` can be typed into at once. */
export function Dialog({ title, onClose, children, wide, drawer, icon }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean; drawer?: boolean; icon?: IconName }) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const d = ref.current!;
    if (!d.open) d.showModal();
    // The browser puts the focus on the first button, which closes the window. React's autoFocus comes too early for this.
    d.querySelector<HTMLElement>("[data-first]")?.focus();
    return () => d.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className={drawer ? "drawer" : wide ? "wide" : ""}
      aria-labelledby={id}
      onClick={drawer ? (e) => { if (e.target === ref.current) onClose(); } : undefined}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <header>
        <h2 id={id}>{icon && <Icon name={icon} />}{title}</h2>
        {/* A question can stand inside a form. Without its type, this button would send that form. */}
        <button type="button" className="plain close" aria-label="Close" onClick={onClose}><Icon name="close" /></button>
      </header>
      <div className="dialog-body">{children}</div>
    </dialog>
  );
}

/** A few choices side by side, of which one is on. */
export function Segments<T extends string | number>({ label, value, options, onChange }: { label: string; value: T; options: readonly (readonly [T, string, IconName?])[]; onChange: (value: T) => void }) {
  const name = useId();
  return (
    <fieldset className="segments">
      <legend className="sr">{label}</legend>
      {options.map(([id, text, icon]) => <label key={id}><input type="radio" name={name} checked={id === value} onChange={() => onChange(id)} />{icon && <Icon name={icon} />}<span>{text}</span></label>)}
    </fieldset>
  );
}

export interface MenuItem { key: string; label: ReactNode; note?: ReactNode; icon?: IconName; /** One of several choices that is on now, or not. */ on?: boolean; danger?: boolean; pick: () => void }
export interface MenuGroup { title?: string; items: MenuItem[] }

/** A button that opens a list. The browser closes it again, with Escape or a press beside it. */
export function Menu({ button, label, title, groups, className = "button normal", end, disabled, children }: { button: ReactNode; title?: string; disabled?: boolean; label?: string; groups: MenuGroup[]; className?: string; /** Lines up with the right side of the button. */ end?: boolean; children?: ReactNode | ((close: () => void) => ReactNode) }) {
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const from = useRef<HTMLButtonElement>(null);
  const place = () => {
    const b = from.current!.getBoundingClientRect(), m = box.current!, s = m.style;
    const below = innerHeight - b.bottom - 14, above = b.top - 14;
    s.maxHeight = `${Math.min(560, Math.max(below, above))}px`;
    const wide = m.offsetWidth, high = m.offsetHeight;
    s.left = `${Math.max(8, Math.min(end ? b.right - wide : b.left, document.documentElement.clientWidth - wide - 8))}px`;
    const up = high > below && above > below;
    // Held at the side of the button, also when a search makes the list shorter.
    s.top = up ? "auto" : `${b.bottom + 6}px`;
    s.bottom = up ? `${innerHeight - b.top + 6}px` : "auto";
  };
  const close = () => box.current?.hidePopover();
  const step = (e: React.KeyboardEvent) => {
    const go = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (!go) return;
    e.preventDefault();
    const all = [...box.current!.querySelectorAll<HTMLElement>(".menu-item")], at = all.indexOf(document.activeElement as HTMLElement);
    all[at < 0 ? (go > 0 ? 0 : all.length - 1) : (at + go + all.length) % all.length]?.focus();
  };
  return (
    <>
      <button ref={from} type="button" className={className} popoverTarget={id} aria-label={label} title={title} disabled={disabled}>{button}</button>
      <div ref={box} id={id} popover="auto" className="menu" onKeyDown={step}
        onBeforeToggle={(e) => { if (e.newState === "open") box.current!.style.visibility = "hidden"; }}
        onToggle={(e) => { if (e.newState !== "open") return; place(); box.current!.style.visibility = ""; ((matchMedia("(hover: hover)").matches && box.current!.querySelector<HTMLElement>("[data-first]")) || box.current!.querySelector<HTMLElement>(".menu-item[aria-current]") || box.current!.querySelector<HTMLElement>(".menu-item"))?.focus({ preventScroll: true }); addEventListener("scroll", close, { once: true }); }}>
        {groups.map((g, i) => (
          <div key={g.title ?? i} role="group" aria-label={g.title}>
            {g.title && <p className="menu-title">{g.title}</p>}
            {g.items.map((item) => (
              <button key={item.key} type="button" className={`menu-item ${item.danger ? "bad-text" : ""}`} aria-current={item.on || undefined} onClick={() => { close(); item.pick(); }}>
                {item.icon && <Icon name={item.icon} />}
                <span className="grow">{item.label}{item.note && <span className="of muted">{item.note}</span>}</span>
                {item.on !== undefined && <span className="on">{item.on && <Icon name="check" />}</span>}
              </button>
            ))}
          </div>
        ))}
        {typeof children === "function" ? children(close) : children}
      </div>
    </>
  );
}

/** A second click is needed for things that cannot be undone. */
export function ConfirmButton({ children, question, confirm, onConfirm, busy, disabled, kind = "quiet", tone = "danger" }: { /** The button that goes ahead. */ tone?: "danger" | "primary"; children: ReactNode; question: string; confirm: string; onConfirm: () => void; busy?: boolean; disabled?: boolean; kind?: "quiet" | "normal" | "danger" | "primary" }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button kind={kind} busy={busy} disabled={disabled} onClick={() => setOpen(true)}>{children}</Button>
      {open && (
        <Dialog title="Please confirm" onClose={() => setOpen(false)}>
          <p>{question}</p>
          <div className="actions">
            <Button onClick={() => setOpen(false)}>Cancel</Button>
            <Button kind={tone} onClick={() => { setOpen(false); onConfirm(); }}>{confirm}</Button>
          </div>
        </Dialog>
      )}
    </>
  );
}

export function Notice({ kind = "info", title, children }: { kind?: "info" | "warn" | "bad" | "good"; title?: string; children?: ReactNode }) {
  return (
    <div className={`notice ${kind}`} role={kind === "bad" ? "alert" : undefined}>
      {title && <strong>{title}</strong>}
      {children && <div>{children}</div>}
    </div>
  );
}

/** A mistake in one screen must not leave the whole app blank. */
export class Safety extends Component<{ children: ReactNode }, { error: Error | null }> {
  override state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  override render() {
    if (!this.state.error) return this.props.children;
    return (
      <Notice kind="bad" title="This screen has a problem">
        Your data is safe and planned posts still go out. <button type="button" className="plain" style={{ fontSize: "1rem", textDecoration: "underline" }} onClick={() => location.reload()}>Load the page again</button>
        <details><summary>Details for a bug report</summary>{this.state.error.message}</details>
      </Notice>
    );
  }
}

export function Loading({ error }: { error?: string | null }) {
  return error ? <Notice kind="bad" title="This page could not be loaded">{error}</Notice> : <p className="muted loading"><span className="spinner" aria-hidden /> Loading…</p>;
}

export const Badge = ({ tone, children }: { tone: "good" | "warn" | "bad" | "info" | "plain"; children: ReactNode }) => <span className={`badge ${tone}`}>{children}</span>;

const POST_STATUS: Record<PostStatus, ["good" | "warn" | "bad" | "info" | "plain", string]> = {
  draft: ["plain", "Draft"], review: ["warn", "Waiting for approval"], approved: ["info", "Approved"], finished: ["good", "Finished"],
};
export const StatusBadge = ({ status }: { status: PostStatus }) => <Badge tone={POST_STATUS[status][0]}>{POST_STATUS[status][1]}</Badge>;

export const TARGET_STATUS: Record<TargetStatus, ["good" | "warn" | "bad" | "info" | "plain", string]> = {
  idle: ["plain", "Not approved"], queued: ["info", "Planned"], sending: ["info", "Posting now"], sent: ["good", "Posted"], failed: ["bad", "Not posted"],
  unknown: ["bad", "Please check"], missed: ["warn", "Missed its time"], assist: ["warn", "Your turn to post"], done: ["good", "Posted by you"], skipped: ["plain", "Skipped"], removed: ["plain", "Deleted"],
};

export async function copyText(text: string): Promise<void> {
  const blocked = () => new Error("Copying is blocked by the browser. Select the text and copy it by hand.");
  // The modern way needs https or localhost. A server reached over plain http needs the old way.
  if (navigator.clipboard && isSecureContext) return navigator.clipboard.writeText(text).catch(() => { throw blocked(); });
  const area = document.createElement("textarea");
  area.value = text;
  area.style.cssText = "position:fixed;opacity:0";
  (document.querySelector("dialog[open]") ?? document.body).append(area);
  area.select();
  const ok = document.execCommand("copy");
  area.remove();
  if (!ok) throw blocked();
}
