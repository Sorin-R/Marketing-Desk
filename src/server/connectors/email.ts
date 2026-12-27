import nodemailer from "nodemailer";
import type { Attachment } from "nodemailer/lib/mailer/index.js";
import { ADDRESS } from "../../shared/contacts.ts";
import { chosen, words } from "./beside.ts";
import { type Connector, type Credentials, PublishError } from "./types.ts";
import { toHtml } from "./wordpress.ts";

const MAX_RECIPIENTS = 100;

export function recipients(text: string | undefined): string[] {
  const list = [...new Set((text ?? "").split(/[\s,;]+/).map((a) => a.trim().toLowerCase()).filter(Boolean))];
  const bad = list.filter((a) => !ADDRESS.test(a));
  if (bad.length) throw new PublishError("fatal", `Not an email address: ${bad.slice(0, 3).join(", ")}`);
  if (!list.length) throw new PublishError("fatal", "Add at least one recipient.");
  if (list.length > MAX_RECIPIENTS) throw new PublishError("fatal", `This channel is for small lists of up to ${MAX_RECIPIENTS} people. You entered ${list.length}.`);
  return list;
}

export function mailTransport(creds: Credentials) {
  const port = Number(creds.port || 587);
  return nodemailer.createTransport({
    host: creds.host!.trim(),
    port,
    secure: port === 465,
    // Never send the password or the letter over an open line. "localhost" is for testing.
    requireTLS: port !== 465 && !["localhost", "127.0.0.1"].includes(creds.host!.trim()),
    auth: creds.user ? { user: creds.user, pass: creds.password ?? "" } : undefined,
    connectionTimeout: 20_000,
    socketTimeout: 60_000,
    disableFileAccess: true,
    disableUrlAccess: true,
  });
}

export interface MailError extends Error {
  code?: string;
  syscall?: string;
  responseCode?: number;
  command?: string;
}

export function mailProblem(error: unknown): PublishError {
  const e = error as MailError;
  if (e.code === "EAUTH") return new PublishError("fatal", "The mail server did not accept the user name or password. Gmail and Outlook need an app password.");
  if (e.code === "EDNS" || e.code === "ENOTFOUND") return new PublishError("fatal", "The mail server was not found. Check its name.");
  if (e.code === "ETLS") return new PublishError("fatal", "The mail server does not offer a secure connection on this port. Try 465 or 587.");
  if (e.responseCode && e.responseCode >= 500) return new PublishError("fatal", `The mail server refused the message (${e.responseCode}).`);
  if (e.responseCode && e.responseCode >= 400) return new PublishError("retry", "The mail server asks to try again later.");
  // Only a connection that never opened is safe to repeat. The library names every other break "CONN" too, also after the letter was handed over.
  if (e.syscall === "connect" || /^(Connection timeout|Greeting never received)/.test(e.message)) return new PublishError("retry", "Could not connect to the mail server.");
  return new PublishError("unknown", "The connection to the mail server broke while sending.");
}

/** The frame of every letter: readable on a phone, with the reason for receiving it at the end. */
/** `preview`: inboxes show it next to the subject. In the letter itself nobody sees it. The empty signs keep the rest of the letter out of that line. */
const hidden = (preview: string) => preview && `<div style="display:none;max-height:0;overflow:hidden">${preview.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")}${"&#847;&zwnj;&nbsp;".repeat(60)}</div>`;
export const letterHtml = (body: string, foot: string, preview = "") =>
  `<!doctype html><html><body style="font:16px/1.5 system-ui,sans-serif;max-width:600px;margin:0 auto;padding:16px">${hidden(preview)}${body}<hr style="border:0;border-top:1px solid #ddd;margin:32px 0 12px"><div style="font-size:13px;color:#666">${toHtml(foot)}</div></body></html>`;

export const email: Connector = {
  network: "email",
  name: "Email",
  description: "Sends the post as an email to a small list of people who agreed to receive it.",
  fields: [
    { key: "host", label: "Mail server (SMTP)", type: "text", required: true, placeholder: "smtp.gmail.com" },
    { key: "port", label: "Port", type: "number", value: "587", required: true, help: "587 or 465." },
    { key: "user", label: "User name", type: "text", placeholder: "you@yourshop.com" },
    { key: "password", label: "Password", type: "secret", help: "Gmail and Outlook need an app password." },
    { key: "from", label: "Sender address", type: "text", required: true, placeholder: "you@yourshop.com" },
    { key: "fromName", label: "Sender name", type: "text", required: true, placeholder: "Your Shop" },
    { key: "address", label: "Business postal address", type: "text", required: true, help: "Shown at the bottom. Many countries require it in promotional email." },
    { key: "recipients", label: "Recipients", type: "textarea", help: `One address per line, up to ${MAX_RECIPIENTS}. Each person gets a separate email and cannot see the others. Leave it empty if only your contacts and your email tools use this account.` },
    { key: "consent", label: "These people agreed to receive promotional email from my business", type: "checkbox" },
  ],
  guide: [
    "Find the SMTP details in the help pages of your email provider.",
    "With Gmail or Outlook, switch on two-step sign-in and create an app password.",
    "When someone replies with “unsubscribe”, remove their address from this list.",
  ],
  limits: { text: 100_000, media: 5, mediaTypes: ["image/jpeg", "image/png", "image/gif"], mediaSize: 5_000_000, needsTitle: true },
  hosts: () => [],
  ways: () => ({
    edit: { by: "no", note: "A letter cannot be changed after it was sent." },
    remove: { by: "no", note: "A letter cannot be taken back after it was sent." },
  }),

  async verify(ctx) {
    const some = !!ctx.creds.recipients?.trim();
    if (some && ctx.creds.consent !== "true") throw new PublishError("fatal", "Please confirm that these people agreed to receive your email.");
    if (!ADDRESS.test(ctx.creds.from!.trim())) throw new PublishError("fatal", "The sender address is not a valid email address.");
    const list = some ? recipients(ctx.creds.recipients) : [];
    const mail = mailTransport(ctx.creds);
    try {
      await mail.verify();
    } catch (e) {
      const known = mailProblem(e);
      throw known.kind === "unknown" ? new PublishError("fatal", "The mail server could not be checked.") : known;
    } finally {
      mail.close();
    }
    return { label: `${ctx.creds.fromName} · ${some ? `${list.length} ${list.length === 1 ? "person" : "people"}` : "for contacts and email tools"}` };
  },

  async publish(ctx, post) {
    // Someone who said stop to one email gets none of the others either.
    const all = recipients(ctx.creds.recipients);
    const list = all.filter((a) => !ctx.optedOut(a));
    if (!list.length) throw new PublishError("fatal", "Everyone on this list asked for no more email.");
    const done = new Set((ctx.state.sent as string[] | undefined) ?? []);
    const refused = new Set((ctx.state.refused as string[] | undefined) ?? []);
    const from = ctx.creds.from!.trim();
    const attachments: Attachment[] = [];
    for (const [i, m] of post.media.entries()) attachments.push({ filename: m.name, content: await m.read(), contentType: m.mime, cid: `image${i}@post` });
    const foot = `You receive this email because you agreed to hear from ${ctx.creds.fromName}. To stop, reply with “unsubscribe”.\n${ctx.creds.address}`;
    const pictures = post.media.map((m, i) => `<p><img src="cid:image${i}@post" alt="${m.alt.replace(/[<>&"]/g, "")}" style="max-width:100%;height:auto"></p>`).join("");
    const html = letterHtml(`${pictures}${toHtml(post.text)}`, foot, words(chosen(post), "preview"));
    const mail = mailTransport(ctx.creds);
    try {
      for (const to of list) {
        if (done.has(to) || refused.has(to)) continue;
        try {
          await mail.sendMail({
            from: { name: ctx.creds.fromName!, address: from },
            to,
            subject: post.title,
            text: `${post.text}\n\n--\n${foot}`,
            html,
            attachments,
            headers: { "List-Unsubscribe": `<mailto:${from}?subject=unsubscribe>` },
          });
          done.add(to);
        } catch (e) {
          const known = mailProblem(e);
          // One wrong address must not stop the letter for everyone else.
          if (known.kind === "fatal" && (e as MailError).command === "RCPT TO") refused.add(to);
          else if (known.kind === "unknown") throw new PublishError("unknown", `The connection to the mail server broke while sending to ${to}. ${done.size} of ${list.length} people already have the email. If you send it again, they are left out, but ${to} may get it twice.`);
          else throw known;
        } finally {
          // Saved after every person, so that a second attempt leaves out everyone who has the email.
          ctx.state.sent = [...done];
          ctx.state.refused = [...refused];
          ctx.saveState();
        }
      }
    } finally {
      mail.close();
    }
    if (!done.size) throw new PublishError("fatal", "The mail server refused every recipient.");
    return { id: `${done.size} sent${refused.size ? `, ${refused.size} refused: ${[...refused].join(", ")}` : ""}` };
  },
};
