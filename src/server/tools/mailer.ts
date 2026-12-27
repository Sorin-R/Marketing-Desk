import { randomBytes } from "node:crypto";
import { accountCredentials } from "../accounts.ts";
import { ADDRESS } from "../../shared/contacts.ts";
import { letterHtml, type MailError, mailProblem, mailTransport } from "../connectors/email.ts";
import type { Credentials } from "../connectors/types.ts";
import { toHtml } from "../connectors/wordpress.ts";
import type { Ctx } from "../context.ts";
import { stopped } from "../place.ts";
import { all, one, run } from "../db.ts";
import { addOptOut, isOptedOut } from "../optouts.ts";
import type { Space } from "./data.ts";

const EVERY = 5_000;
const AT_ONCE = 20;
const MAX_TRIES = 5;

export interface Letter { to: string; name: string; subject: string; text: string }
export interface MailRow {
  id: number; tool_id: string; space: Space; campaign: string; address: string; name: string; subject: string; text: string; token: string;
  status: "waiting" | "sending" | "sent" | "failed" | "unknown" | "optedout" | "cancelled"; attempts: number; next_try_at: number | null; error: string | null; created_at: number; sent_at: number | null;
}

/** The mail account a tool sends through: the chosen one, or the only one there is. */
export function mailAccount(ctx: Ctx, chosen: number | null | undefined): { id: number; creds: Credentials } | null {
  const rows = all<{ id: number }>(ctx.db, "SELECT id FROM accounts WHERE network = 'email' ORDER BY id");
  const id = rows.find((r) => r.id === chosen)?.id ?? rows[0]?.id;
  return id === undefined ? null : { id, creds: accountCredentials(ctx, id) };
}
export const ownAddress = (creds: Credentials): string => creds.from!.trim();

export const newToken = () => randomBytes(18).toString("base64url");

/** Only a server has an address that a reader can open. Without it, people stop the emails by answering. */
export const hasStopLink = (ctx: Ctx): boolean => !!ctx.env.publicUrl?.startsWith("https://");

/** The way out is added by the app, so a tool cannot leave it away. */
function compose(ctx: Ctx, creds: Credentials, letter: Letter, token: string | null) {
  const link = token && hasStopLink(ctx) ? `${ctx.env.publicUrl}/unsubscribe/${token}` : null;
  const from = ownAddress(creds);
  const reason = `You receive this email because you agreed to hear from ${creds.fromName}.`;
  const foot = `${reason} ${link ? `To stop, open this page: ${link}` : "To stop, reply with “unsubscribe”."}\n${creds.address}`;
  return {
    from: { name: creds.fromName!, address: from },
    to: letter.name ? { name: letter.name, address: letter.to } : letter.to,
    subject: letter.subject,
    text: `${letter.text}\n\n--\n${foot}`,
    html: letterHtml(toHtml(letter.text), foot),
    headers: {
      "List-Unsubscribe": `${link ? `<${link}>, ` : ""}<mailto:${from}?subject=unsubscribe>`,
      ...(link && { "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" }),
    },
  };
}

/** One letter right now, to the owner. */
export async function sendTest(ctx: Ctx, creds: Credentials, letter: Letter): Promise<void> {
  const mail = mailTransport(creds);
  try {
    await mail.sendMail(compose(ctx, creds, letter, null));
  } catch (e) {
    throw mailProblem(e);
  } finally {
    mail.close();
  }
}

type Waiting = Pick<MailRow, "id" | "address" | "name" | "subject" | "text" | "token" | "attempts">;
export interface Outbox<T extends Waiting> {
  table: "tool_mail" | "letters";
  creds: Credentials;
  letters: T[];
  /** Asked before every letter, because the Stop button, "switch off" and a withdrawn yes count from this second, not from the next round. */
  goOn: () => boolean;
  /** This person may still get it. */
  allowed?: (letter: T) => boolean;
  problem: (text: string | null) => void;
}

/** One letter after the other, and never the same one twice. */
export async function sendLetters<T extends Waiting>(ctx: Ctx, { table, creds, letters, goOn, allowed, problem }: Outbox<T>): Promise<void> {
  const mail = mailTransport(creds);
  try {
    for (const m of letters) {
      if (!goOn()) return;
      const drop = isOptedOut(ctx, m.address) ? "optedout" : allowed && !allowed(m) ? "cancelled" : null;
      if (drop) {
        run(ctx.db, `UPDATE ${table} SET status = ?, text = '' WHERE id = ? AND status = 'waiting'`, drop, m.id);
        continue;
      }
      if (!run(ctx.db, `UPDATE ${table} SET status = 'sending', attempts = attempts + 1 WHERE id = ? AND status = 'waiting'`, m.id).changes) continue;
      const end = (status: MailRow["status"], error: string | null = null) =>
        run(ctx.db, `UPDATE ${table} SET status = ?, error = ?, text = '', sent_at = ? WHERE id = ?`, status, error, ctx.now(), m.id);
      const wait = (minutes: number, error: string) => run(ctx.db, `UPDATE ${table} SET status = 'waiting', error = ?, next_try_at = ? WHERE id = ?`, error, ctx.now() + minutes * 60_000, m.id);
      try {
        await mail.sendMail(compose(ctx, creds, { to: m.address, name: m.name, subject: m.subject, text: m.text }, m.token));
        end("sent");
        problem(null);
      } catch (e) {
        const p = mailProblem(e);
        if (p.kind === "unknown") end("unknown", p.message);
        else if ((e as MailError).command === "RCPT TO" && p.kind === "fatal") end("failed", "The mail server refused this address.");
        else if (m.attempts + 1 >= MAX_TRIES) end("failed", p.message);
        else {
          // The account has a problem, not this one address. Everybody waits.
          wait(p.kind === "retry" ? 5 : 30, p.message);
          problem(p.message);
          return;
        }
      }
    }
  } finally {
    mail.close();
  }
}

/** Sends the letters of the tools slowly and within the daily limit. */
export class Mailer {
  #ctx: Ctx;
  #timer: NodeJS.Timeout | null = null;
  #running: Promise<void> | null = null;

  constructor(ctx: Ctx) {
    this.#ctx = ctx;
  }

  start(): void {
    // Nobody knows whether these arrived, so they are not sent again.
    run(this.#ctx.db, "UPDATE tool_mail SET status = 'unknown', text = '', error = 'The app stopped while sending.' WHERE status = 'sending'");
    this.#timer = setInterval(() => void this.tick(), EVERY);
  }

  async stop(): Promise<void> {
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = null;
    await this.#running;
  }

  idle = (): Promise<unknown> => Promise.resolve(this.#running);

  tick(): Promise<void> {
    this.#running ??= this.#work()
      .catch((e: unknown) => console.error("Mailer:", e))
      .finally(() => (this.#running = null));
    return this.#running;
  }

  async #work(): Promise<void> {
    const ctx = this.#ctx;
    if (stopped(ctx)) return;
    const now = ctx.now();
    const tools = all<{ id: string; options: string }>(
      ctx.db, "SELECT id, options FROM tools WHERE status = 'on' AND id IN (SELECT DISTINCT tool_id FROM tool_mail WHERE status = 'waiting' AND space = 'live' AND (next_try_at IS NULL OR next_try_at <= ?))", now,
    );
    for (const t of tools) {
      const options = JSON.parse(t.options) as { emailAccountId?: number | null; dailyEmails?: number };
      const today = one<{ n: number }>(ctx.db, "SELECT COUNT(*) n FROM tool_mail WHERE tool_id = ? AND space = 'live' AND sent_at > ? AND status IN ('sent', 'unknown')", t.id, now - 86_400_000)!.n;
      const room = Math.min((options.dailyEmails ?? DAILY) - today, AT_ONCE);
      if (room <= 0) continue;
      const account = mailAccount(ctx, options.emailAccountId);
      if (!account) {
        this.#problem(t.id, "No mail account is connected. Add one in Channels.");
        continue;
      }
      await sendLetters(ctx, {
        table: "tool_mail", creds: account.creds, problem: (text) => this.#problem(t.id, text),
        letters: all<MailRow>(ctx.db, "SELECT * FROM tool_mail WHERE tool_id = ? AND space = 'live' AND status = 'waiting' AND (next_try_at IS NULL OR next_try_at <= ?) ORDER BY id LIMIT ?", t.id, now, room),
        goOn: () => !stopped(ctx) && one<{ status: string }>(ctx.db, "SELECT status FROM tools WHERE id = ?", t.id)?.status === "on",
      });
    }
  }

  #problem(tool: string, text: string | null): void {
    run(this.#ctx.db, "UPDATE tools SET mail_problem = ? WHERE id = ?", text, tool);
  }
}

export const DAILY = 300;

export function readAddress(value: unknown): string | null {
  const a = String(value ?? "").trim().toLowerCase();
  return ADDRESS.test(a) ? a : null;
}

/** Someone pressed the link in a letter. The answer is the same for a wrong link, so nobody can test addresses. */
/** Says whether the link belongs to a letter of this business. */
export function unsubscribe(ctx: Ctx, token: string): boolean {
  const row = one<{ address: string }>(ctx.db, "SELECT address FROM tool_mail WHERE token = ?1 UNION ALL SELECT address FROM letters WHERE token = ?1 UNION ALL SELECT address FROM stop_links WHERE token = ?1", token);
  if (row?.address) addOptOut(ctx, row.address, "person");
  return row !== undefined;
}
