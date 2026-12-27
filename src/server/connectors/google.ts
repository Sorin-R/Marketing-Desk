import type { HttpReply } from "./http.ts";
import { challenge, heard, keyPlace, signInPage } from "./oauth.ts";
import type { ConnectorCtx, SignIn } from "./types.ts";

/** What YouTube and Google Business have in common: the sign-in, and the form in which Google says no. */
export const googleKeys = keyPlace({ name: "Google", address: "https://oauth2.googleapis.com/token", form: ({ id = "", secret = "" }) => ({ client_id: id, client_secret: secret }) });
export const GOOGLE_KEYS_HOST = "oauth2.googleapis.com";

export const googlePage = (scope: string): SignIn["page"] => ({ id }, { back, state, verifier }) =>
  signInPage("https://accounts.google.com/o/oauth2/v2/auth", { client_id: id, redirect_uri: back, response_type: "code", scope, state, code_challenge: challenge(verifier), code_challenge_method: "S256", access_type: "offline", prompt: "consent" });

export interface GoogleNo {
  status: number;
  reason: string;
  /** Google's own words, without keys in them. */
  said: string;
  /** Google's notes for programs, such as the service that is switched off. */
  about: Record<string, string>;
}
export function googleNo(ctx: ConnectorCtx, reply: HttpReply): GoogleNo {
  let error: { message?: string; status?: string; errors?: { reason?: string }[]; details?: { reason?: string; metadata?: Record<string, string> }[] } = {};
  try {
    error = (JSON.parse(reply.text) as { error?: typeof error }).error ?? {};
  } catch {
    // An error page. The status says enough.
  }
  const info = Array.isArray(error.details) ? error.details.find((d) => d.reason) : undefined;
  return { status: reply.status, reason: error.errors?.[0]?.reason ?? info?.reason ?? error.status ?? String(reply.status), said: heard(ctx, error.message).replace(/<[^>]*>/g, ""), about: info?.metadata ?? {} };
}
/** The owner has to switch this service on in their project at Google. */
export const switchedOff = (no: GoogleNo): boolean => /accessNotConfigured|SERVICE_DISABLED/.test(no.reason) || /has not been used in project|is disabled/i.test(no.said);

const SOON = 30 * 86_400_000;
/** Google ends the sign-ins of unfinished projects after a week. */
export function endsSoon(ctx: ConnectorCtx): { note?: string } {
  const until = Number(ctx.creds.until);
  return until - ctx.now() < SOON ? { note: `Google ends this sign-in on ${new Date(until).toLocaleDateString("en", { day: "numeric", month: "long", timeZone: "UTC" })}, because your Google project is still in its test phase. Set it up as the guide says, and the sign-in stays.` } : {};
}
