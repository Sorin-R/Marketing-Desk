import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { all, type Db, one, run } from "../db.ts";
import { ToolError } from "./sandbox/run.ts";

export type Space = "live" | "trial";
export interface DataRow { name: string; id: string; value: string }
type Change = { op: "put"; name: string; id: string; value: string } | { op: "remove"; name: string; id: string } | { op: "clear"; name: string };

const MAX_ROWS = 200_000;
const MAX_VALUE = 200_000;
/** All that one run may write. Everything waits in memory until the run is over. */
const MAX_RUN = 50_000_000;
const NAME = /^[a-z][a-z0-9_-]{0,39}$/i;
const KEY = /^[a-z_][a-z0-9_]{0,59}$/i;

/**
 * What a tool stores. A run works on a copy in memory, and its changes are written in one step when it succeeds.
 * So a preview changes nothing, and a tool that breaks halfway leaves nothing half done.
 */
export class ToolData {
  #db: Db;
  #tool: string;
  #space: string;
  #source: Db | null;
  #loaded = new Set<string>();
  #seed: string;
  #ids = 0;
  #written = 0;
  #rows = new Map<string, number>();
  readonly changes: Change[] = [];
  readonly readOnly: boolean;

  private constructor(o: { db: Db; tool: string; space: string; source: Db | null; seed: string; readOnly: boolean }) {
    this.#db = o.db;
    this.#tool = o.tool;
    this.#space = o.space;
    this.#source = o.source;
    this.#seed = o.seed;
    this.readOnly = o.readOnly;
  }

  static reader(db: Db, tool: string, space: Space): ToolData {
    return new ToolData({ db, tool, space, source: null, seed: "", readOnly: true });
  }

  /** `source` null starts empty, as the tests do. */
  static copy(source: Db | null, tool: string, space: Space, seed: string): ToolData {
    const db = new DatabaseSync(":memory:");
    db.exec("CREATE TABLE tool_data (tool_id TEXT, space TEXT, name TEXT, id TEXT, value TEXT, UNIQUE (tool_id, space, name, id)) STRICT");
    return new ToolData({ db, tool, space, source, seed, readOnly: false });
  }

  close(): void {
    if (!this.readOnly) this.#db.close();
  }

  /** Call inside a transaction of the app's database. */
  commit(target: Db): void {
    for (const c of this.changes) {
      if (c.op === "put") putRow(target, this.#tool, this.#space, c);
      else if (c.op === "remove") run(target, "DELETE FROM tool_data WHERE tool_id = ? AND space = ? AND name = ? AND id = ?", this.#tool, this.#space, c.name, c.id);
      else run(target, "DELETE FROM tool_data WHERE tool_id = ? AND space = ? AND name = ?", this.#tool, this.#space, c.name);
    }
  }

  #open(name: unknown): string {
    if (typeof name !== "string" || !NAME.test(name)) throw new ToolError(`Not a valid name for a data list: ${String(name)}`);
    if (this.#source && !this.#loaded.has(name)) {
      this.#loaded.add(name);
      this.#db.exec("BEGIN");
      for (const r of all<DataRow>(this.#source, "SELECT name, id, value FROM tool_data WHERE tool_id = ? AND space = ? AND name = ? ORDER BY rowid", this.#tool, this.#space, name)) putRow(this.#db, this.#tool, this.#space, r);
      this.#db.exec("COMMIT");
    }
    return name;
  }

  #change(c: Change): void {
    if (this.readOnly) throw new ToolError("A page only shows data. Change data in an action.");
    this.#written += c.op === "put" ? c.value.length : 100;
    if (this.#written > MAX_RUN) throw new ToolError(`One run can store up to ${MAX_RUN / 1e6} MB.`);
    this.changes.push(c);
    if (c.op === "put") putRow(this.#db, this.#tool, this.#space, c);
    else if (c.op === "remove") run(this.#db, "DELETE FROM tool_data WHERE tool_id = ? AND space = ? AND name = ? AND id = ?", this.#tool, this.#space, c.name, c.id);
    else run(this.#db, "DELETE FROM tool_data WHERE tool_id = ? AND space = ? AND name = ?", this.#tool, this.#space, c.name);
  }

  #where(name: string, where: unknown, search?: unknown): { sql: string; params: (string | number | null)[] } {
    let sql = "tool_id = ? AND space = ? AND name = ?";
    const params: (string | number | null)[] = [this.#tool, this.#space, name];
    for (const [k, v] of Object.entries((where ?? {}) as Record<string, unknown>)) {
      if (k === "id") {
        sql += " AND id = ?";
        params.push(String(v));
        continue;
      }
      if (!KEY.test(k)) throw new ToolError(`Not a valid field name: ${k}`);
      if (v === null || v === undefined) sql += ` AND json_extract(value, '$.${k}') IS NULL`;
      else if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") {
        sql += ` AND json_extract(value, '$.${k}') = ?`;
        params.push(typeof v === "boolean" ? +v : v);
      } else throw new ToolError(`where.${k} must be a text, number, true, false or null.`);
    }
    if (typeof search === "string" && search.trim()) {
      sql += " AND value LIKE ? ESCAPE '\\'";
      params.push(`%${JSON.stringify(search.trim()).slice(1, -1).replace(/[\\%_]/g, "\\$&")}%`);
    }
    return { sql, params };
  }

  get(name: unknown, id: unknown): unknown {
    const r = one<DataRow>(this.#db, "SELECT id, value FROM tool_data WHERE tool_id = ? AND space = ? AND name = ? AND id = ?", this.#tool, this.#space, this.#open(name), String(id));
    return r ? item(r) : null;
  }

  list(name: unknown, o: { where?: unknown; search?: unknown; sort?: unknown; desc?: unknown; limit?: unknown; offset?: unknown } = {}): unknown[] {
    const { sql, params } = this.#where(this.#open(name), o.where, o.search);
    if (o.sort !== undefined && o.sort !== "id" && (typeof o.sort !== "string" || !KEY.test(o.sort))) throw new ToolError("sort must be a field name.");
    const order = o.sort === undefined ? "rowid" : o.sort === "id" ? "id" : `json_extract(value, '$.${o.sort as string}')`;
    const whole = (v: unknown, max: number, usual: number) => (typeof v === "number" && v >= 0 ? Math.min(Math.floor(v), max) : usual);
    return all<DataRow>(this.#db, `SELECT id, value FROM tool_data WHERE ${sql} ORDER BY ${order} ${o.desc ? "DESC" : "ASC"}, rowid LIMIT ? OFFSET ?`, ...params, whole(o.limit, 50_000, 50_000), whole(o.offset, 1e9, 0)).map(item);
  }

  count(name: unknown, where: unknown): number {
    const { sql, params } = this.#where(this.#open(name), where);
    return one<{ n: number }>(this.#db, `SELECT COUNT(*) n FROM tool_data WHERE ${sql}`, ...params)!.n;
  }

  #write(name: string, id: string, value: unknown): unknown {
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new ToolError("Only objects can be stored.");
    if (!id || id.length > 200) throw new ToolError("The id is not valid.");
    const { id: _, ...rest } = value as Record<string, unknown>;
    const text = JSON.stringify(rest);
    if (text.length > MAX_VALUE) throw new ToolError("One item is too large to store.");
    this.#change({ op: "put", name, id, value: text });
    return { ...rest, id };
  }

  /** Counting anew for each item would be slow. So it is counted only when the list seems full, because some items may have gone since. */
  #room(name: string, more: number): void {
    let have = this.#rows.get(name) ?? this.count(name, {});
    if (have + more > MAX_ROWS) have = this.count(name, {});
    if (have + more > MAX_ROWS) throw new ToolError(`A list can hold up to ${MAX_ROWS} items.`);
    this.#rows.set(name, have + more);
  }

  addMany(name: unknown, values: unknown): unknown[] {
    const list = this.#open(name);
    if (!Array.isArray(values)) throw new ToolError("addMany needs a list.");
    this.#room(list, values.length);
    return values.map((v) => this.#write(list, typeof (v as { id?: unknown } | null)?.id === "string" ? (v as { id: string }).id : createHash("sha256").update(`${this.#seed}/data/${this.#ids++}`).digest("hex").slice(0, 16), v));
  }

  put(name: unknown, id: unknown, value: unknown): unknown {
    const list = this.#open(name);
    if (!this.get(list, id)) this.#room(list, 1);
    return this.#write(list, String(id ?? ""), value);
  }

  update(name: unknown, id: unknown, change: unknown): unknown {
    const old = this.get(name, id);
    if (!old) throw new ToolError("This item no longer exists.");
    return this.#write(String(name), String(id), { ...old, ...(change as object) });
  }

  remove(name: unknown, id: unknown): boolean {
    if (!this.get(name, id)) return false;
    this.#change({ op: "remove", name: String(name), id: String(id) });
    return true;
  }

  clear(name: unknown): void {
    this.#change({ op: "clear", name: this.#open(name) });
  }

  answer(method: string, a: unknown[]): unknown {
    switch (method) {
      case "data.get": return this.get(a[0], a[1]);
      case "data.list": return this.list(a[0], (a[1] ?? {}) as object);
      case "data.count": return this.count(a[0], a[1]);
      case "data.add": return this.addMany(a[0], [a[1]])[0];
      case "data.addMany": return this.addMany(a[0], a[1]);
      case "data.put": return this.put(a[0], a[1], a[2]);
      case "data.update": return this.update(a[0], a[1], a[2]);
      case "data.remove": return this.remove(a[0], a[1]);
      case "data.clear": return void this.clear(a[0]);
      default: throw new ToolError(`Unknown request: ${method}`);
    }
  }
}

const item = (r: DataRow) => ({ ...(JSON.parse(r.value) as object), id: r.id });

export function putRow(db: Db, tool: string, space: string, r: DataRow): void {
  run(db, "INSERT INTO tool_data (tool_id, space, name, id, value) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO UPDATE SET value = excluded.value", tool, space, r.name, r.id, r.value);
}

export const allRows = (db: Db, tool: string, space: Space): DataRow[] => all<DataRow>(db, "SELECT name, id, value FROM tool_data WHERE tool_id = ? AND space = ? ORDER BY rowid", tool, space);

export function clearSpace(db: Db, tool: string, space: Space): void {
  run(db, "DELETE FROM tool_data WHERE tool_id = ? AND space = ?", tool, space);
  run(db, "DELETE FROM tool_mail WHERE tool_id = ? AND space = ?", tool, space);
}
