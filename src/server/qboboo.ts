/** The editor of Qboboo. Its documentation is at docs.qboboo.com. */
import { z } from "zod";
import type { Share } from "../shared/editor.ts";
import { UserError } from "./context.ts";
import type { EditorCall, EditorKind } from "./editor-kinds.ts";

const count = z.number().nonnegative();
const known = <T extends z.ZodType>(schema: T) => schema.optional().catch(undefined);
/** Only what is shown is read. The answer also has the name and the email address of the account, and those are not kept. */
const account = z.object({
  account: known(z.object({ plan: known(z.string().max(40)), origin: known(z.string().max(300)) })),
  limits: known(z.object({ sessions: known(count), jobs: known(count), storage: known(count) })),
  usage: known(z.object({ sessions: known(count), jobs: known(count), storage: known(count) })),
});
const pass = z.object({ sessionToken: z.string().min(1).max(10_000), editorOrigin: z.string(), expiresAt: z.number() });

export const qboboo: EditorKind = {
  place: { api: "https://api.qboboo.com", page: "https://editor.qboboo.com" },
  script: (place) => `${place.page}/sdk/qboboo.js`,
  frame: (place) => place.page,

  /** Asking for the numbers does not count as an opening. */
  async look(call) {
    const { account: a, limits, usage } = account.parse(await ask(call, "GET", "/v1/account"));
    const share = (what: "sessions" | "jobs" | "storage"): Share | null => (usage?.[what] === undefined || limits?.[what] === undefined ? null : { used: usage[what], most: limits[what] });
    return { address: a?.origin ?? null, plan: a?.plan ?? null, openings: share("sessions"), videos: share("jobs"), storage: share("storage") };
  },

  async open(call, address, person) {
    const got = pass.safeParse(await ask(call, "POST", "/v1/sessions", { origin: address, userId: person }));
    // The pass goes to that address, so it must be the one that this app allows.
    if (!got.success || got.data.editorOrigin !== call.place.page) throw new UserError("Qboboo sent an answer that this app does not understand. Look for a newer version of the app.", 502);
    return got.data;
  },
};

async function ask({ place, fetch, key }: EditorCall, method: "GET" | "POST", path: string, body?: { origin: string; userId: string }): Promise<unknown> {
  let r: Response;
  try {
    r = await fetch(`${place.api}${path}`, {
      method, redirect: "error", signal: AbortSignal.timeout(15_000),
      headers: { authorization: `Bearer ${key}`, ...(body && { "content-type": "application/json" }) }, ...(body && { body: JSON.stringify(body) }),
    });
  } catch {
    throw new UserError("Qboboo does not answer. Check the internet connection, and try again in a few minutes.", 502);
  }
  const answer = (await r.json().catch(() => null)) as { code?: unknown; metric?: unknown } | null;
  if (r.ok && answer) return answer;
  throw new UserError(problem(r.status, answer, body?.origin), 409);
}

const USED_UP: Record<string, string> = {
  sessions: "You have opened the editor as often as your Qboboo plan allows this month.",
  jobs: "You have finished as many videos as your Qboboo plan allows this month. Photos still work.",
  storage: "Your storage at Qboboo is full. Delete old drafts in the editor.",
};
function problem(status: number, answer: { code?: unknown; metric?: unknown } | null, address?: string): string {
  if (status === 401) return "Qboboo does not accept this key. Copy it once more, or make a new one in its dashboard.";
  if (status === 400 && address) return `Qboboo does not take the address ${address}. It must begin with https, or be the computer itself, like http://localhost:4600.`;
  if (status === 403 && address) return `Your key of Qboboo does not belong to ${address}. In the dashboard of Qboboo, under API keys, press “Edit website” beside your key and enter exactly this address. If it is there already, look whether your account is active.`;
  if (status === 403 || status === 400) return "Qboboo refuses this account. Look in its dashboard whether the account is active.";
  if (status === 429 && answer?.code === "plan_limit") return `${USED_UP[String(answer.metric)] ?? "Your Qboboo plan is used up."} The dashboard has larger plans, and the count begins again on the first day of the month.`;
  if (status === 429) return "Too much is going on at Qboboo right now. Try again in a few minutes.";
  return `Qboboo has a problem at the moment (${status}). Try again later.`;
}
