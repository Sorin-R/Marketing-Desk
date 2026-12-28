import type { Job, JobId, Watch } from "../shared/watch.ts";
import { utcToLocal } from "../shared/time.ts";
import type { Agent } from "./agent.ts";
import type { Competitors } from "./competitors.ts";
import { type Ctx, getSettings } from "./context.ts";
import { one } from "./db.ts";
import type { Inbox } from "./inbox.ts";
import type { Planner } from "./plan.ts";
import type { Results } from "./results.ts";

/** The parts of one business. The shared part is not among them, so nothing of another business can show here. */
interface Workers { ctx: Ctx; agent: Agent; planner: Planner; inbox: Inbox; results: Results; competitors: Competitors }

/** What each background job is doing. Everything here is counted or read, nothing is guessed, and no AI is asked. The page asks for it often, so it stays small. */
export function watch({ ctx, agent, planner, inbox, results, competitors }: Workers): Watch {
  const number = (sql: string) => one<{ n: number | null }>(ctx.db, sql)?.n ?? null;
  const channels = number("SELECT COUNT(*) AS n FROM accounts")!;
  const local = (at: number | null) => (at === null ? null : utcToLocal(at, getSettings(ctx).timezone));
  const job = (id: JobId, busy: string | null, last: number | null, next: string | null, count: number, on: boolean): Job => ({ id, busy, last, next, count, on });

  const queue = "FROM posts p WHERE p.status = 'approved' AND EXISTS (SELECT 1 FROM post_targets t WHERE t.post_id = p.id AND t.status = 'queued')";
  const sending = number("SELECT COUNT(*) AS n FROM post_targets WHERE status = 'sending'")!;
  const drafts = number("SELECT COUNT(*) AS n FROM plan_ideas i JOIN posts p ON p.id = i.post_id WHERE i.plan_id = (SELECT MAX(id) FROM plans) AND i.dropped = 0 AND p.status = 'review'")!;
  const watched = number("SELECT COUNT(*) AS n FROM competitors")!;
  const week = planner.next();
  return {
    chat: agent.working(),
    jobs: [
      job("publish", sending ? "Publishing a post" : null, number("SELECT MAX(sent_at) AS n FROM post_targets"), local(number(`SELECT MIN(p.scheduled_at) AS n ${queue}`)), number(`SELECT COUNT(*) AS n ${queue}`)!, channels > 0),
      job("plan", planner.busy(), number("SELECT MAX(created_at) AS n FROM plans"), week, drafts, week !== null),
      job("inbox", inbox.busy(), number("SELECT MAX(read_at) AS n FROM inbox_channels"), null, inbox.count().waiting, number("SELECT COUNT(*) AS n FROM inbox_channels WHERE read_at IS NOT NULL")! > 0),
      job("results", results.busy(), number("SELECT MAX(n) AS n FROM (SELECT MAX(read_at) AS n FROM results WHERE by_hand = 0 UNION ALL SELECT MAX(read_at) FROM account_numbers)"), null, number("SELECT COUNT(*) AS n FROM results WHERE read_at IS NOT NULL")!, channels > 0),
      job("competitors", competitors.busy(), number("SELECT MAX(read_at) AS n FROM competitor_places"), null, competitors.events.count(), watched > 0),
    ],
  };
}
