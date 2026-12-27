import { connectorCtx, freshCredentials } from "./accounts.ts";
import { connector } from "./connectors/index.ts";
import { type Credentials, PublishError } from "./connectors/types.ts";
import { audit, type Ctx } from "./context.ts";
import { asleep } from "./place.ts";
import { all, run } from "./db.ts";

const EVERY = 3_600_000;
/** From here on, the owner should know that renewing does not work. */
const WORRY = 14 * 24 * 3_600_000;
/** Keys for an hour are changed when somebody needs them, and at least this often, so that the sign-in stays alive. */
const WEEK = 7 * 24 * 3_600_000;

const inDays = (left: number): string => {
  const days = Math.max(0, Math.floor(left / 86_400_000));
  return days ? `in ${days} ${days === 1 ? "day" : "days"}` : "today";
};

/** Some networks give keys that run out. This gets a new one long before, so that nobody has to think of it. */
export class Keys {
  #ctx: Ctx;
  #timer: NodeJS.Timeout | null = null;
  #running: Promise<void> | null = null;

  constructor(ctx: Ctx) {
    this.#ctx = ctx;
  }

  start(): void {
    this.#timer = setInterval(() => void this.tick(), EVERY);
    void this.tick();
  }

  async stop(): Promise<void> {
    if (this.#timer) clearInterval(this.#timer);
    await this.#running;
  }

  idle = (): Promise<unknown> => Promise.resolve(this.#running);

  tick(): Promise<void> {
    if (asleep(this.#ctx)) return Promise.resolve();
    return (this.#running ??= this.#work().catch((e: unknown) => console.error("Keys:", e)).finally(() => (this.#running = null)));
  }

  /** The account still works, so this is only a word in time. */
  #warn(a: { id: number; credentials: string }, words: string): void {
    run(this.#ctx.db, "UPDATE accounts SET last_error = ? WHERE id = ? AND credentials = ? AND status = 'ok'", words, a.id, a.credentials);
  }

  async #work(): Promise<void> {
    const ctx = this.#ctx;
    for (const a of all<{ id: number; network: string; label: string; credentials: string }>(ctx.db, "SELECT id, network, label, credentials FROM accounts")) {
      const c = connector(ctx, a.network);
      if (!c) continue;
      const creds = ctx.vault.decryptJson<Credentials>(a.credentials);
      const left = Number(creds.until) - ctx.now();
      if (!c.renew) {
        // Only the owner can make a new key here, so this comes in good time.
        if (left < WORRY) this.#warn(a, left > 0 ? `The key runs out ${inDays(left)}, and this network gives no key that renews itself. Press Connect again and paste a new one.` : `The key has run out by now. Press Connect again and paste a new one.`);
        continue;
      }
      try {
        if (creds.ends) {
          // Most of them have ended, and that is fine: somebody who needs one gets a new one.
          const now = ctx.now() - Number(creds.since) < WEEK ? creds : await freshCredentials(ctx, a.id, WEEK);
          const until = Number(now.until);
          const rest = until - ctx.now();
          if (rest < WORRY) run(ctx.db, "UPDATE accounts SET last_error = ? WHERE id = ? AND status = 'ok'", `The sign-in ends ${inDays(rest)}. Press Connect again and sign in once more.`, a.id);
          continue;
        }
        const next = await c.renew(connectorCtx(ctx, c, creds));
        if (!next) continue;
        // Only if the owner has not connected the account again in the meantime.
        const { changes } = run(ctx.db, "UPDATE accounts SET credentials = ?, last_error = CASE status WHEN 'ok' THEN NULL ELSE last_error END WHERE id = ? AND credentials = ?", ctx.vault.encryptJson(next), a.id, a.credentials);
        if (changes) audit(ctx, "publisher", "account.key_renewed", { network: a.network, label: a.label });
      } catch (e) {
        const known = e instanceof PublishError ? e : null;
        if (!known) console.error(`Renewing the key for ${a.network} failed unexpectedly:`, e);
        if (known?.login) run(ctx.db, "UPDATE accounts SET status = 'error', last_error = ? WHERE id = ? AND credentials = ?", known.message, a.id, a.credentials);
        else if (left < WORRY) this.#warn(a, `The key runs out ${inDays(left)}, and the app could not renew it. It tries again every hour. If this stays, press Connect again.`);
      }
    }
  }
}
