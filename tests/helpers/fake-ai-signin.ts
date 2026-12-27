/**
 * Small versions of the sign-ins of ChatGPT and OpenRouter that keep to the rules in their documentation of December 2026:
 * a code works once and only with its secret, every renewal makes the last key worthless, an ID token carries a real seal,
 * and a ChatGPT plan refuses whatever OpenAI says it refuses.
 */
import { createHash, generateKeyPairSync, randomUUID, sign } from "node:crypto";

const HOME = "https://auth.openai.com";
const PLAN = "chatgpt.tokens.use.direct";
const FORBIDDEN = ["background", "conversation", "max_output_tokens", "max_tool_calls", "metadata", "moderation", "multi_agent", "prompt", "prompt_cache_retention", "safety_identifier", "temperature", "top_logprobs", "top_p", "truncation", "user", "previous_response_id"];
const sha = (s: string) => createHash("sha256").update(s).digest("base64url");
const no = (status: number, code: string, more: object = {}) => Response.json({ error: { code, message: `Refused: ${code}`, ...more } }, { status });

interface Pending { client: string; back: string; challenge: string; nonce: string; scopes: string; sub: string; email: string }

export interface FakeAiSignIn {
  log: string[]; revoked: string[]; renewed: number; bodies: any[];
  onRequest: (at: string) => Response | Error | undefined;
  forge: (claims: Record<string, unknown>) => Record<string, unknown>;
  broken: boolean;
  endKeys(): void;
  disconnect(): void;
  allow(page: string, answer?: { no?: true; withoutPlan?: true; sub?: string; email?: string }): { back: string; code: string };
  fetch: typeof fetch;
}

export function fakeAiSignIn(o: { now?: () => number; /** Where a pretend model answers. */ model?: string } = {}): FakeAiSignIn {
  const now = o.now ?? Date.now;
  const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const codes = new Map<string, Pending>(), routerCodes = new Map<string, string>();
  const access = new Map<string, { ends: number; client: string }>(), refresh = new Map<string, Omit<Pending, "back" | "challenge" | "nonce">>();
  const clients = new Map<string, string>();
  let n = 0;
  const me: FakeAiSignIn = {
    /** Every request, without its keys. */
    log: [], revoked: [], renewed: 0, bodies: [],
    /** Answers in place of the service. */
    onRequest: () => undefined,
    /** Changes the ID token before it goes out. */
    forge: (claims) => claims,
    broken: false,
    /** Ends every short key at once, as if somebody had changed the password. */
    endKeys: () => access.clear(),
    disconnect: () => { access.clear(); refresh.clear(); },
    /** What the user does on the page of the service. Returns the address to which it sends them back. "": the page only shows the code. */
    allow(page, answer = {}) {
      const p = new URL(page), q = p.searchParams;
      if (p.origin === "https://openrouter.ai") {
        if (p.pathname !== "/auth" || q.get("code_challenge_method") !== "S256" || !q.get("code_challenge")) throw new Error("OpenRouter: the address is wrong");
        const code = `router-${++n}-code`;
        routerCodes.set(code, q.get("code_challenge")!);
        const back = q.get("callback_url");
        if (!back) return { back: "", code };
        return { back: `${back}?${new URLSearchParams({ code, ...(q.get("state") && { state: q.get("state")! }) })}`, code };
      }
      const client = q.get("client_id")!, first = client === "dynamic_agent_client", back = q.get("redirect_uri")!;
      if (`${p.origin}${p.pathname}` !== `${HOME}/api/accounts/authorize`) throw new Error("ChatGPT: the address is wrong");
      if (!/^http:\/\/127\.0\.0\.1:\d+\/connect\/chatgpt$/.test(back)) throw new Error("ChatGPT: the way back is wrong");
      if (!/^urn:uuid:[\da-f-]{36}$/.test(q.get("ext_agent_host_id") ?? "")) throw new Error("ChatGPT: the host is missing");
      if (first !== q.has("agent_name_hint") || (!first && !clients.has(client))) throw new Error("ChatGPT: unknown client");
      if (q.get("response_type") !== "code" || q.get("resource") !== "https://api.openai.com/v1" || !q.get("nonce") || q.get("code_challenge_method") !== "S256" || !q.get("scope")!.split(" ").includes(PLAN)) throw new Error("ChatGPT: something is missing");
      const state = q.get("state")!;
      if (answer.no) return { back: `${back}?${new URLSearchParams({ error: "access_denied", state })}`, code: "" };
      const sub = answer.sub ?? (first ? "user-1" : clients.get(client)!), issued = first ? `oaiapp_${++n}` : client;
      if (first) clients.set(issued, sub);
      const scopes = q.get("scope")!.split(" ").filter((s) => s !== PLAN || !answer.withoutPlan).join(" ");
      const code = `chatgpt-${++n}-code`;
      codes.set(code, { client: issued, back, challenge: q.get("code_challenge")!, nonce: q.get("nonce")!, scopes, sub, email: answer.email ?? "owner@shop.example" });
      return { back: `${back}?${new URLSearchParams({ code, state, scope: scopes, ...(first && { client_id: issued }) })}`, code };
    },
    fetch: (async (input: string | URL | Request, init: RequestInit = {}) => {
      const url = new URL(input instanceof Request ? input.url : String(input)), headers = new Headers(init.headers);
      const at = `${init.method?.toUpperCase() ?? "GET"} ${url.host}${url.pathname}`;
      me.log.push(at);
      const instead = me.onRequest(at);
      if (instead instanceof Error) throw instead;
      if (instead) return instead;
      if (at === "GET auth.openai.com/.well-known/jwks.json") return Response.json({ keys: [{ ...publicKey.export({ format: "jwk" }), kid: "k1", alg: "RS256", use: "sig" }] });
      if (at === "POST openrouter.ai/api/v1/auth/keys") {
        const b = JSON.parse(String(init.body)) as { code: string; code_verifier: string };
        const wanted = routerCodes.get(b.code);
        routerCodes.delete(b.code);
        return wanted && wanted === sha(b.code_verifier) ? Response.json({ key: "sk-or-v1-invented-for-tests-wxyz", user_id: "u" }) : Response.json({ error: { message: "Invalid code" } }, { status: 403 });
      }
      const form = url.host === "auth.openai.com" ? new URLSearchParams(String(init.body)) : null;
      const give = (g: Omit<Pending, "back" | "challenge" | "nonce">, nonce?: string) => {
        const a = `access-${randomUUID()}`, r = `refresh-${randomUUID()}`;
        access.set(a, { ends: now() + 3_600_000, client: g.client });
        refresh.set(r, g);
        const part = (x: object) => Buffer.from(JSON.stringify(x)).toString("base64url");
        const body = `${part({ alg: "RS256", kid: "k1" })}.${part(me.forge({ iss: HOME, aud: [g.client], sub: g.sub, email: g.email, exp: Math.floor(now() / 1000) + 3_600, iat: Math.floor(now() / 1000), nonce }))}`;
        const seal = sign("RSA-SHA256", Buffer.from(body), privateKey).toString("base64url");
        return Response.json({ access_token: a, refresh_token: r, token_type: "Bearer", expires_in: 3_600, scope: g.scopes, ...(nonce && { id_token: `${body}.${me.broken ? `${seal.slice(0, -8)}AAAAAAAA` : seal}` }) });
      };
      if (at === "POST auth.openai.com/api/accounts/oauth/token" && form?.get("grant_type") === "authorization_code") {
        const p = codes.get(form.get("code") ?? "");
        codes.delete(form.get("code") ?? "");
        if (!p || p.client !== form.get("client_id") || p.back !== form.get("redirect_uri") || p.challenge !== sha(form.get("code_verifier") ?? "") || form.get("resource") !== "https://api.openai.com/v1") return Response.json({ error: "invalid_grant" }, { status: 400 });
        return give(p, p.nonce);
      }
      if (at === "POST auth.openai.com/api/accounts/oauth/token") {
        const old = form!.get("refresh_token") ?? "", g = refresh.get(old);
        if (form!.has("scope")) return Response.json({ error: "invalid_scope" }, { status: 400 });
        if (!g || g.client !== form!.get("client_id")) return Response.json({ error: "refresh_token_reused" }, { status: 400 });
        refresh.delete(old);
        me.renewed++;
        return give(g);
      }
      if (at === "POST auth.openai.com/api/accounts/oauth/revoke") {
        me.revoked.push(form!.get("client_id")!);
        refresh.delete(form!.get("token") ?? "");
        return new Response("", { status: 200 });
      }
      if (url.host === "api.openai.com") {
        const key = access.get(headers.get("authorization")?.replace("Bearer ", "") ?? "");
        if (!key || key.ends < now()) return no(401, "subscription_sharing_invalid_user");
        if (at === "GET api.openai.com/v1/models") return Response.json({ models: [{ slug: "gpt-best", display_name: "GPT Best", visibility: "list" }, { slug: "gpt-hidden", display_name: "Hidden", visibility: "hide" }, { slug: "gpt-quick", display_name: "GPT Quick", visibility: "list" }] });
        if (at !== "POST api.openai.com/v1/responses") return no(403, "subscription_sharing_route_not_supported");
        const body = JSON.parse(String(init.body));
        me.bodies.push(body);
        const bad = FORBIDDEN.find((f) => f in body) ?? (body.store !== false ? "store" : !body.stream ? "stream" : !Array.isArray(body.input) ? "input" : (body.tools ?? []).some((t: any) => t.type === "function" || t.type === "image_generation") ? "tools" : body.input.some((i: any) => i.type === "function_call" && !i.namespace) ? "input" : null);
        if (bad) return no(400, "subscription_sharing_unsupported_capability", { param: bad });
        if (!o.model) return no(503, "subscription_sharing_usage_unavailable");
        return fetch(`${o.model}/v1/responses`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...body, tools: body.tools?.flatMap((t: any) => (t.type === "namespace" ? t.tools : [t])) }), signal: init.signal });
      }
      throw new Error(`Nobody answers at ${at}`);
    }) as typeof fetch,
  };
  return me;
}
