import type { Quality } from "../shared/pictures.ts";
import { isTimeZone } from "../shared/time.ts";
import type { EditorId } from "../shared/editor.ts";
import type { Competitors } from "./competitors.ts";
import type { Digests } from "./digest.ts";
import { type Db, one, run } from "./db.ts";
import type { EditorPlace } from "./editor-kinds.ts";
import type { Env } from "./env.ts";
import type { Studio } from "./studio.ts";
import type { Tools } from "./tools/service.ts";
import type { Videos } from "./videos.ts";
import { openVault, type Vault } from "./vault.ts";

export interface Settings {
  timezone: string;
  /** The Stop button. While true nothing is published. */
  paused: boolean;
  /** A post later than this is not sent silently: the user is asked first. */
  lateMinutes: number;
  /** Networks where sanctions rules may apply stay off until the user allows them. */
  allowRestricted: boolean;
  /** Which LLM connection does which job. "default" covers the ones not listed. */
  roles: Partial<Record<"default" | "chat" | "writing" | "checking" | "learning", number>>;
  /** Which connection makes pictures. Without a choice the app takes the first one that can. */
  pictures?: { connectionId: number; model: string; quality: Quality };
  /** Which connection makes videos, and which one music. */
  shots?: { connectionId: number; model: string };
  tunes?: { connectionId: number; model: string };
  /** Dollars a month for videos from an AI. null: no limit. */
  videoLimit?: number | null;
  /** The usual voice, such as "openai:marin". */
  voice?: string;
  /** The business's own websites. Links to them get a mark in posts and emails. Empty: no marks. */
  sites: string[];
  /** An AI compares the facts in a post with the business profile before the owner approves it. */
  checkFacts: boolean;
  /** For the amounts of purchases. Without a choice it follows from the time zone. */
  currency?: string;
}

/** The AI models belong to all businesses, and so does the choice which one does which job. */
const SHARED = ["roles", "pictures", "shots", "tunes", "videoLimit", "voice"] as const;

const DEFAULTS: Settings = { timezone: "UTC", paused: false, lateMinutes: 120, allowRestricted: false, roles: {}, sites: [], checkFacts: true };

/** What all businesses share: the login, the AI models, the connection to a server, and the list of businesses. */
export interface Hub {
  env: Env;
  /** The shared database. */
  db: Db;
  vault: Vault;
  now: () => number;
  /** All outgoing requests from connectors and the page reader go through this. */
  fetch: typeof fetch;
  /** Everything is being moved to the server or back at this moment. Nothing may be written then. */
  moving?: boolean;
  /** Tests only: a pretended downloader for videos, as the words that start it. */
  helper?: string[];
  /** Tests only: other places for the photo and video editors. */
  editors: Partial<Record<EditorId, EditorPlace>>;
  /** Tests only: lets the page reader open addresses on this machine. */
  allowPrivatePages?: boolean;
  /** Only a business has this. So the compiler notices when one is given where the shared part is meant, or the other way round. */
  hub?: never;
}

/** One business. "db" and the folder in "env" are its own, so whatever is read or written through this cannot reach another business. */
export interface Ctx extends Omit<Hub, "moving" | "hub"> {
  hub: Hub;
  /** Its name in addresses and in the shared database. */
  business: string;
  /** It is being deleted, or replaced after a move. Nothing may begin any more. */
  closed?: boolean;
  /** Tools made in the chat. Set once at the start. */
  tools?: Tools;
  /** Makes pictures. Set once at the start. */
  studio?: Studio;
  /** Plans videos. Set once at the start. */
  videos?: Videos;
  /** Looks at other businesses. Set once at the start. */
  competitors?: Competitors;
  /** The reports of the own numbers. */
  digests?: Digests;
}

/** The parts that do not depend on where the shared database comes from. */
export const createHub = (env: Env, db: Db, overrides: Partial<Hub> = {}): Hub => ({
  env, db,
  vault: overrides.vault ?? openVault(env),
  now: overrides.now ?? Date.now,
  editors: overrides.editors ?? {},
  allowPrivatePages: overrides.allowPrivatePages,
  helper: overrides.helper,
  fetch: overrides.fetch ?? ((input, init) => fetch(input, init)),
});

type Row = { value: string };
const saved = <T>(db: Db, key: string): Partial<T> => {
  const row = one<Row>(db, "SELECT value FROM settings WHERE key = ?", key);
  return row ? (JSON.parse(row.value) as Partial<T>) : {};
};
const save = (db: Db, key: string, value: unknown) =>
  run(db, "INSERT INTO settings VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", key, JSON.stringify(value));

export function getSettings(ctx: Ctx): Settings {
  return { ...DEFAULTS, ...saved<Settings>(ctx.db, "app"), ...saved<Settings>(ctx.hub.db, "models") };
}

export function saveSettings(ctx: Ctx, change: Partial<Settings>): Settings {
  if (change.timezone !== undefined && !isTimeZone(change.timezone)) throw new UserError("Unknown time zone");
  const all = Object.entries({ ...getSettings(ctx), ...change });
  const shared = (key: string) => (SHARED as readonly string[]).includes(key);
  const keys = Object.keys(change);
  if (keys.some(shared)) save(ctx.hub.db, "models", Object.fromEntries(all.filter(([k]) => shared(k))));
  if (!keys.every(shared)) save(ctx.db, "app", Object.fromEntries(all.filter(([k]) => !shared(k))));
  return getSettings(ctx);
}

/** With a business, this goes to its own list. With the hub, to the list about the app as a whole. */
export function audit(ctx: Pick<Hub, "db" | "now">, actor: string, action: string, detail: unknown = {}): void {
  run(ctx.db, "INSERT INTO audit (at, actor, action, detail) VALUES (?, ?, ?, ?)", ctx.now(), actor, action, JSON.stringify(detail));
}

/** An error whose message is written for the user and is safe to show. */
export class UserError extends Error {
  status: 400 | 401 | 403 | 404 | 409 | 413 | 429 | 502;
  constructor(message: string, status: UserError["status"] = 400) {
    super(message);
    this.name = "UserError";
    this.status = status;
  }
}
