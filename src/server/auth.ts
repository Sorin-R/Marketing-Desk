import { createHash, randomBytes, randomInt, scrypt, timingSafeEqual } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { audit, type Hub, UserError } from "./context.ts";
import { one, run } from "./db.ts";

const SESSION_DAYS = 30;
const COST = { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

export interface User {
  id: number;
  name: string;
}

function derive(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password.normalize("NFKC"), salt, 32, COST, (e, key) => (e ? reject(e) : resolve(key)));
  });
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  return `scrypt.${salt.toString("base64url")}.${(await derive(password, salt)).toString("base64url")}`;
}

export async function checkPassword(password: string, stored: string): Promise<boolean> {
  const [, salt, hash] = stored.split(".");
  if (!salt || !hash) return false;
  return timingSafeEqual(await derive(password, Buffer.from(salt, "base64url")), Buffer.from(hash, "base64url"));
}

const sha = (text: string) => createHash("sha256").update(text).digest("hex");

export class Auth {
  #ctx: Hub;
  #failures = new Map<string, { count: number; until: number }>();
  #setupCode: string | null = null;

  constructor(ctx: Hub) {
    this.#ctx = ctx;
    if (ctx.env.mode === "server" && this.needsSetup()) this.#createSetupCode();
  }

  #codeFile() {
    return path.join(this.#ctx.env.dataDir, "setup-code.txt");
  }

  /** On a server anyone could open the page first, so setup asks for a code only the owner can read. */
  #createSetupCode() {
    const letters = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
    this.#setupCode = Array.from({ length: 10 }, () => letters[randomInt(letters.length)]).join("");
    fs.writeFileSync(this.#codeFile(), `${this.#setupCode}\n`, { mode: 0o600 });
  }

  get setupCode(): string | null {
    return this.#setupCode;
  }

  needsSetup(): boolean {
    return one(this.#ctx.db, "SELECT 1 FROM users LIMIT 1") === undefined;
  }

  /**
   * Slows down password guessing: after 5 failures the wait doubles, up to 15 minutes. A try counts before the
   * slow check starts, so that many tries at the same moment do not slip through. Call the result when it was right.
   */
  #attempt(source: string): () => void {
    const now = this.#ctx.now();
    const f = this.#failures.get(source);
    if (f && f.until > now) throw new UserError(`Too many attempts. Try again in ${Math.ceil((f.until - now) / 1000)} seconds.`, 429);
    const count = (f?.count ?? 0) + 1;
    // Taken out first, so that the list stays in the order of the last try. Only the oldest makes room.
    this.#failures.delete(source);
    if (this.#failures.size >= 10_000) this.#failures.delete(this.#failures.keys().next().value!);
    this.#failures.set(source, { count, until: count < 5 ? now : now + Math.min(2 ** (count - 5) * 5_000, 900_000) });
    return () => void this.#failures.delete(source);
  }

  async setup(input: { name: string; password: string; code?: string }, source: string): Promise<User> {
    if (!this.needsSetup()) throw new UserError("The owner account already exists. Please sign in.", 409);
    if (this.#setupCode) {
      const right = this.#attempt(source);
      const given = sha((input.code ?? "").trim().toUpperCase());
      if (!timingSafeEqual(Buffer.from(given), Buffer.from(sha(this.#setupCode)))) throw new UserError("The setup code is not correct. It is in the server log and in setup-code.txt.", 403);
      right();
    }
    const password = await hashPassword(input.password);
    if (!this.needsSetup()) throw new UserError("The owner account already exists. Please sign in.", 409);
    const { id } = run(this.#ctx.db, "INSERT INTO users (name, password, created_at) VALUES (?, ?, ?)", input.name.trim(), password, this.#ctx.now());
    this.#setupCode = null;
    fs.rmSync(this.#codeFile(), { force: true });
    audit(this.#ctx, "user", "account.created");
    return { id, name: input.name.trim() };
  }

  async login(input: { name: string; password: string }, source: string): Promise<User> {
    const right = this.#attempt(source);
    const row = one<User & { password: string }>(this.#ctx.db, "SELECT id, name, password FROM users WHERE name = ?", input.name.trim());
    // Always do the slow work, so the response time does not reveal whether a name exists.
    const ok = await checkPassword(input.password, row?.password ?? `scrypt.${"A".repeat(22)}.${"A".repeat(43)}`);
    if (!row || !ok) throw new UserError("The name or password is not correct.", 401);
    right();
    return { id: row.id, name: row.name };
  }

  async changePassword(user: User, current: string, next: string): Promise<void> {
    // Somebody at an open screen must not be able to try out passwords here either.
    const right = this.#attempt(`user ${user.id}`);
    const row = one<{ password: string }>(this.#ctx.db, "SELECT password FROM users WHERE id = ?", user.id);
    if (!row || !(await checkPassword(current, row.password))) throw new UserError("The current password is not correct.", 403);
    right();
    run(this.#ctx.db, "UPDATE users SET password = ? WHERE id = ?", await hashPassword(next), user.id);
    run(this.#ctx.db, "DELETE FROM sessions WHERE user_id = ?", user.id);
    audit(this.#ctx, "user", "password.changed");
  }

  /** Before a step that is more than the open screen should allow. */
  async confirm(user: User, password: string): Promise<void> {
    const right = this.#attempt(`user ${user.id}`);
    const row = one<{ password: string }>(this.#ctx.db, "SELECT password FROM users WHERE id = ?", user.id);
    if (!row || !(await checkPassword(password, row.password))) throw new UserError("The password is not correct. It is the one you use to sign in here.", 403);
    right();
  }

  startSession(user: User): { token: string; maxAge: number } {
    const token = randomBytes(32).toString("base64url");
    const maxAge = SESSION_DAYS * 86_400;
    run(this.#ctx.db, "DELETE FROM sessions WHERE expires_at < ?", this.#ctx.now());
    // Only a hash is stored, so a copied database cannot be used to sign in.
    run(this.#ctx.db, "INSERT INTO sessions VALUES (?, ?, ?)", sha(token), user.id, this.#ctx.now() + maxAge * 1000);
    return { token, maxAge };
  }

  readSession(token: string | undefined): User | null {
    if (!token) return null;
    return (
      one<User>(
        this.#ctx.db,
        "SELECT u.id, u.name FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ? AND s.expires_at > ?",
        sha(token),
        this.#ctx.now(),
      ) ?? null
    );
  }

  endSession(token: string | undefined): void {
    if (token) run(this.#ctx.db, "DELETE FROM sessions WHERE id = ?", sha(token));
  }
}
