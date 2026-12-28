/** A small Qboboo that keeps to its documentation of December 2026: keys, one website per key, and limits per month. */
export const KEY = "qb_live_invented_0123456789";
export const PERSON = "Zebra Person";
export function fakeQboboo() {
  const state = {
    keys: new Set([KEY]), origin: "http://127.0.0.1", plan: "starter",
    limits: { sessions: 100, jobs: 10, storage: 134_217_728 } as Record<string, number>,
    usage: { sessions: 0, jobs: 0, storage: 0 } as Record<string, number>,
    /** Every request, without its key. */
    log: [] as { method: string; path: string; body: any }[],
    onRequest: undefined as undefined | ((path: string) => Response | Error | undefined),
  };
  const say = (status: number, body: object) => Response.json(body, { status });
  const no = (status: number, error: string, more: object = {}) => say(status, { success: false, error, ...more });
  const fetch = (async (input: string | URL, init: RequestInit = {}) => {
    const url = new URL(input), body = typeof init.body === "string" ? JSON.parse(init.body) : undefined;
    if (url.origin !== "https://api.qboboo.com") throw new Error(`This test must not reach ${url.origin}`);
    state.log.push({ method: init.method ?? "GET", path: url.pathname, body });
    const special = state.onRequest?.(url.pathname);
    if (special instanceof Error) throw special;
    if (special) return special;
    if (!state.keys.has((new Headers(init.headers).get("authorization") ?? "").replace("Bearer ", ""))) return no(401, "Invalid API key.");
    if (url.pathname === "/v1/account" && init.method === "GET") {
      return say(200, { success: true, account: { id: "acc_1", name: PERSON, email: "zebra@private.example", origin: state.origin, plan: state.plan }, limits: state.limits, usage: { month: "2026-12", ...state.usage, uploads: 0, saves: 0 }, history: [], billing: { next: null } });
    }
    if (url.pathname === "/v1/sessions" && init.method === "POST") {
      if (!/^(https:\/\/[^/]+|http:\/\/(localhost|127\.0\.0\.1)(:\d+)?)$/.test(body?.origin ?? "")) return no(400, "Invalid origin.");
      if (body.origin !== state.origin) return no(403, "Origin not allowed.");
      if (state.usage.sessions! >= state.limits.sessions!) return no(429, "Limit reached.", { code: "plan_limit", metric: "sessions" });
      state.usage.sessions!++;
      return say(201, { sessionToken: `pass-${state.usage.sessions}`, expiresAt: Date.now() + 3_600_000, editorOrigin: "https://editor.qboboo.com" });
    }
    return no(404, "Not found.");
  }) as typeof globalThis.fetch;
  return Object.assign(state, { fetch });
}
