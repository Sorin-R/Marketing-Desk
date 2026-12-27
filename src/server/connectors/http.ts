import { type Credentials, PublishError } from "./types.ts";

export interface HttpOptions {
  method?: string;
  headers?: Record<string, string>;
  json?: unknown;
  body?: BodyInit;
  /** This request makes the post public. If it breaks halfway nobody can know whether it worked. */
  commit?: boolean;
  /** The network ignores a repeat of this request, so it is safe to send again. */
  repeatable?: boolean;
  timeout?: number;
  /** Status codes the connector handles itself. */
  accept?: number[];
}

export interface HttpReply {
  status: number;
  headers: Headers;
  json: <T = any>() => T;
  text: string;
}

export type Http = (url: string, options?: HttpOptions) => Promise<HttpReply>;

/** Failures from before a connection exists, so nothing can have been posted. */
const NEVER_SENT = new Set(["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "EHOSTUNREACH", "ENETUNREACH", "UND_ERR_CONNECT_TIMEOUT", "CERT_HAS_EXPIRED", "ERR_TLS_CERT_ALTNAME_INVALID", "DEPTH_ZERO_SELF_SIGNED_CERT", "SELF_SIGNED_CERT_IN_CHAIN"]);

/** True when no connection was made, so the other side cannot have received anything. */
export const neverSent = (e: unknown): boolean => NEVER_SENT.has(errorCode(e) ?? "");

function errorCode(e: unknown): string | undefined {
  const cause = (e as { cause?: { code?: string; errors?: { code?: string }[] } }).cause;
  return cause?.code ?? cause?.errors?.[0]?.code;
}

/** Finds the human-readable part of an error answer, whatever the network calls it. */
function explain(text: string): string {
  try {
    const body = JSON.parse(text) as Record<string, unknown>;
    for (const key of ["error_description", "description", "message", "error", "detail"]) {
      const value = body[key];
      if (typeof value === "string" && value) return value;
      if (value && typeof value === "object" && typeof (value as { message?: unknown }).message === "string") return (value as { message: string }).message;
    }
  } catch {
    // Not JSON: usually an HTML error page, which would only confuse the user.
  }
  return "";
}

export function createHttp(options: { fetch: typeof fetch; hosts: string[]; creds: Credentials; secretKeys: string[] }): Http {
  const hosts = new Set(options.hosts.map((h) => h.toLowerCase()));
  const secrets = options.secretKeys.map((k) => options.creds[k]).filter((v): v is string => !!v && v.length > 3);
  const hide = (text: string) => secrets.reduce((t, s) => t.replaceAll(s, "[hidden]").replaceAll(encodeURIComponent(s), "[hidden]"), text).slice(0, 300);

  return async (address, o = {}) => {
    const url = new URL(address);
    if (!hosts.has(url.host.toLowerCase())) throw new PublishError("fatal", `This connector is not allowed to contact ${url.host}.`);
    const headers: Record<string, string> = { "user-agent": "MarketingDesk/0.1", ...o.headers };
    if (o.json !== undefined) headers["content-type"] = "application/json";
    const lost = o.commit && !o.repeatable ? "unknown" : "retry";

    let reply: Response;
    let text: string;
    try {
      reply = await options.fetch(url, {
        method: o.method ?? (o.json !== undefined || o.body !== undefined ? "POST" : "GET"),
        headers,
        body: o.json !== undefined ? JSON.stringify(o.json) : o.body,
        // A redirect could carry the credentials to another site, so it is treated as an error.
        redirect: "manual",
        signal: AbortSignal.timeout(o.timeout ?? 60_000),
      });
      text = await reply.text();
    } catch (e) {
      const code = errorCode(e);
      if (code && NEVER_SENT.has(code)) {
        if (/CERT|TLS|SIGNED/.test(code)) throw new PublishError("fatal", `The security certificate of ${url.host} is not valid.`);
        throw new PublishError("retry", `Could not reach ${url.host}.`);
      }
      throw new PublishError(lost, lost === "unknown" ? `The connection to ${url.host} broke while posting.` : `The connection to ${url.host} failed.`);
    }

    if (reply.ok || o.accept?.includes(reply.status)) {
      return { status: reply.status, headers: reply.headers, text, json: <T>() => {
        try {
          return JSON.parse(text) as T;
        } catch {
          throw new PublishError(lost, `${url.host} sent an answer that could not be read.`);
        }
      } };
    }
    const said = hide(explain(text));
    const tail = said ? ` It said: ${said}` : "";
    if (reply.status >= 300 && reply.status < 400) throw new PublishError("fatal", `${url.host} redirects to another address. Enter the final address, for example with or without "www".`);
    if (reply.status === 429) {
      const after = Number(reply.headers.get("retry-after"));
      throw new PublishError("retry", `${url.host} asks to slow down.`, Number.isFinite(after) && after > 0 ? after * 1000 : null);
    }
    if (reply.status >= 500) throw new PublishError(lost, `${url.host} has a problem on its side (${reply.status}).`);
    if (reply.status === 401 || reply.status === 403) throw new PublishError("fatal", `${url.host} did not accept the login details.${tail}`);
    throw new PublishError("fatal", `${url.host} rejected the request (${reply.status}).${tail}`);
  };
}

/** Turns "mastodon.social", "https://mastodon.social/" and similar into one form. */
export function siteUrl(value: string): URL {
  const text = value.trim();
  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    throw new PublishError("fatal", `"${text}" is not a valid web address.`);
  }
  // Login details must not travel over an open line. "localhost" stays possible for testing.
  if (url.protocol === "http:" && !["localhost", "127.0.0.1"].includes(url.hostname)) throw new PublishError("fatal", "The address must start with https://, so that your login details are protected.");
  if (url.username || url.password) throw new PublishError("fatal", "Remove the login details from the web address.");
  url.pathname = url.pathname.replace(/\/+$/, "");
  url.search = "";
  url.hash = "";
  return url;
}

export const base = (value: string) => siteUrl(value).href.replace(/\/+$/, "");
export const safeHost = (value: string | undefined) => {
  try {
    return value ? [siteUrl(value).host] : [];
  } catch {
    return [];
  }
};

export async function filePart(file: { mime: string; read(): Promise<Buffer> }): Promise<Blob> {
  return new Blob([new Uint8Array(await file.read())], { type: file.mime });
}
