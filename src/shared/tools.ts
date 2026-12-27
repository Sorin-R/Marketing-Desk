/** The tool package format, shared by the server and the screens. docs/tools.md explains it to people and to the AI. */
import type { Limits } from "./types.ts";

export interface ToolField {
  key: string;
  label: string;
  /** "secret" is for settings only: the tool never sees its value. "hidden" is filled in by a button or form, such as the id of a row. */
  type: "text" | "textarea" | "number" | "checkbox" | "select" | "datetime" | "url" | "secret" | "hidden";
  required?: boolean;
  help?: string;
  placeholder?: string;
  value?: string;
  options?: { value: string; label: string }[];
}

export interface ToolPermissions {
  /** Send email through the owner's mail account. */
  email?: boolean;
  /** Read posts and prepare new ones for approval. */
  posts?: boolean;
  /** Read the business profile. */
  business?: boolean;
  /** Ask the owner's AI model. */
  ai?: boolean;
  /** Contact these addresses. "{key}" means the address the owner enters in that setting. */
  web?: string[];
  /** Recipes only: read public web pages. */
  pages?: boolean;
  /** Recipes only: use the other tools. */
  tools?: boolean;
}

export interface ToolAction {
  id: string;
  title: string;
  description: string;
  /** Something leaves the app. The owner sees exactly what before it happens. */
  sends?: boolean;
  input: ToolField[];
}

export interface ToolSchedule {
  action: string;
  title: string;
  every: "hour" | "day" | "week" | "month";
  /** "09:00", on the clock of the business. */
  at?: string;
  /** 1 is Monday. */
  weekday?: number;
  day?: number;
}

export interface ToolManifest {
  format: 1;
  id: string;
  name: string;
  description: string;
  kind: "code" | "connector" | "recipe";
  permissions: ToolPermissions;
  settings: ToolField[];
  /** hidden: reached by a button, not shown as a tab. */
  pages: { id: string; title: string; hidden?: boolean }[];
  actions: ToolAction[];
  schedules: ToolSchedule[];
  /** changes: what it can do with a post that is online, besides publishing. */
  connector?: { network: string; name: string; limits: Limits; guide: string[]; changes?: ("edit" | "remove")[] };
  recipe?: { instructions: string };
}

export interface ToolPackage {
  manifest: ToolManifest;
  code: string;
  tests: string;
}

export interface ToolCheck {
  name: string;
  status: "pass" | "warn" | "fail";
  message: string;
}
export interface ToolReport {
  at: number;
  ok: boolean;
  checks: ToolCheck[];
}

/* What a tool's page can show. It is data, never HTML, so a tool cannot change the app's own screens. */
export interface ToolButton {
  label: string;
  action?: string;
  input?: Record<string, unknown>;
  page?: string;
  params?: Record<string, unknown>;
  style?: "primary" | "normal" | "danger";
  /** Ask this before doing it. */
  ask?: string;
}
export type ToolBlock =
  | { type: "text"; text: string }
  | { type: "notice"; tone?: "info" | "good" | "warn" | "bad"; text: string }
  | { type: "stats"; items: { label: string; value: string | number }[] }
  | { type: "bars"; title?: string; items: { label: string; value: number }[] }
  | { type: "card"; title?: string; text: string }
  | { type: "table"; title?: string; columns: { key: string; label: string }[]; rows: Record<string, unknown>[]; empty?: string }
  | { type: "form"; title?: string; action: string; submit?: string; values?: Record<string, unknown>; fixed?: Record<string, unknown>; options?: Record<string, { value: string; label: string }[]> }
  | { type: "buttons"; items: ToolButton[] };

/** What would leave the app. Shown before the owner says yes. */
export type ToolEffect =
  | { kind: "email"; campaign: string; count: number; to: string[]; subject: string; text: string; skipped: number; hash: string }
  | { kind: "web"; method: string; host: string; url: string; body: string; hash: string }
  | { kind: "post"; title: string; text: string; hash: string };

export interface ToolPreview {
  effects: ToolEffect[];
  message: string;
  /** The tool needs a real answer to go on, so later steps are not shown. */
  partial: boolean;
}

export type ToolStatus = "draft" | "on" | "off" | "moved";

export interface ToolSummary {
  id: string;
  name: string;
  description: string;
  kind: ToolManifest["kind"];
  status: ToolStatus;
  version: number | null;
  draft: number | null;
  /** The checks refused the new version, so it cannot be kept. */
  blocked: boolean;
  /** Something the owner has to do before it works. */
  needs: string[];
}

export interface ToolVersionView {
  version: number;
  note: string;
  createdAt: number;
  approved: boolean;
  origin: string;
  report: ToolReport | null;
}

export interface ToolScheduleView extends ToolSchedule {
  key: string;
  on: boolean;
  /** Runs that send something wait for a yes, unless the owner switched that off. */
  askFirst: boolean;
  sends: boolean;
  nextAt: number | null;
}

export interface ToolOptions {
  emailAccountId?: number | null;
  /** Emails a day, enforced by the app. */
  dailyEmails: number;
  schedules: Record<string, { on?: boolean; askFirst?: boolean; at?: string; weekday?: number; day?: number }>;
  /** While trying a new version: really contact its web addresses. */
  trialWeb?: boolean;
}

export interface ToolDetail extends ToolSummary {
  manifest: ToolManifest;
  draftManifest: ToolManifest | null;
  draftReport: ToolReport | null;
  /** Access the new version asks for that the owner has not approved before. */
  newAccess: string[];
  versions: ToolVersionView[];
  options: ToolOptions;
  /** Secrets are only marked as filled in. */
  settings: Record<string, string>;
  schedules: ToolScheduleView[];
  mail: { waiting: number; problem: string | null } | null;
  /** Set once it was sent to the server. behind: the server has an older version. */
  onServer: { behind: boolean } | null;
}

export interface ToolRunView {
  id: number;
  at: number;
  action: string;
  source: "user" | "assistant" | "schedule";
  status: "done" | "failed" | "waiting" | "declined";
  message: string;
}

export interface ToolRequestView {
  id: number;
  toolId: string;
  toolName: string;
  actionTitle: string;
  input: { label: string; value: string }[];
  source: "assistant" | "schedule" | "user";
  state: "waiting" | "running" | "done" | "failed" | "declined";
  preview: ToolPreview;
  result: string | null;
  createdAt: number;
  trial: boolean;
}

export type ToolActionResult = { state: "done"; message: string; page?: string; params?: Record<string, unknown>; outbox?: ToolEffect[]; chat?: number } | { state: "confirm"; request: ToolRequestView };

/** One plain sentence for each thing a tool may do. The same words appear in every approval. */
export function describeAccess(m: ToolManifest): string[] {
  const p = m.permissions;
  const field = (key: string) => m.settings.find((f) => f.key === key)?.label ?? key;
  return [
    ...(p.email ? ["Send email through your mail account"] : []),
    ...(p.web ?? []).map((h) => `Send data to and get data from ${/^\{(.+)\}$/.test(h) ? `the address you enter in “${field(h.slice(1, -1))}”` : h}`),
    ...(p.posts ? ["Read your posts and their results, and prepare new ones for your approval"] : []),
    ...(p.business ? ["Read your business profile"] : []),
    ...(p.ai ? ["Use your AI model, which may cost money"] : []),
    ...(p.pages ? ["Read public web pages"] : []),
    ...(p.tools ? ["Use your other tools. Anything that sends still waits for you"] : []),
  ];
}

/** Every tool can do this, so it is said once and not listed as extra access. */
export const BASIC_ACCESS = "Keep its own data in this app";

export const newAccess = (next: ToolManifest, approved: string[]): string[] => describeAccess(next).filter((a) => !approved.includes(a));

const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
export function describeSchedule(s: ToolSchedule): string {
  const at = s.at ?? "09:00";
  if (s.every === "hour") return "Every hour";
  if (s.every === "day") return `Every day at ${at}`;
  if (s.every === "week") return `Every ${DAYS[(s.weekday ?? 1) - 1]} at ${at}`;
  return `On day ${s.day ?? 1} of every month at ${at}`;
}
