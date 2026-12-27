import type { Target, Way } from "../shared/types.ts";
import { connector } from "./connectors/index.ts";
import type { Ctx } from "./context.ts";
import { type PostRow, settledOf, type TargetRow } from "./posts.ts";

/** Who can change or delete a post that is online. null when it is not online, or nobody knows. */
export function waysOf(ctx: Ctx, post: Pick<PostRow, "media">, t: TargetRow, name: string): Target["online"] {
  if (t.status !== "sent" && t.status !== "done") return null;
  const c = connector(ctx, t.network);
  const media = (JSON.parse(t.media ?? post.media) as number[]).length;
  const rules = t.assisted ? {} : (c?.ways?.({ media, sentAt: t.sent_at ?? 0, options: settledOf(t) }, JSON.parse(t.state) as Record<string, unknown>, ctx.now()) ?? {});
  const way = (what: "edit" | "remove"): Way => {
    const rule = rules[what];
    if (rule?.by === "no") return rule;
    if (t.assisted) return { by: "hand" };
    if (!c || t.account_id === null) return { by: "hand", note: `The account is not connected any more. Connect the same account again under Channels, or do it yourself on ${name}.` };
    if (!c[what]) return rule ?? { by: "hand", note: `The app cannot ${what === "edit" ? "change" : "delete"} posts on ${name}. You can do it yourself there.` };
    if (!t.remote_id) return { by: "hand", note: `The app does not know which post on ${name} it is. You can do it yourself there.` };
    return rule ?? { by: "app" };
  };
  return { edit: way("edit"), remove: way("remove"), media: media > 0 };
}
