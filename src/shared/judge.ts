/** Is a post ready for one channel? The server and the screens ask here, so they always say the same. */
import { findProblems } from "./limits.ts";
import { hasOf, type Hint, limitsWith, type Look, lookAt, type Options } from "./options.ts";
import { fits, pictureFor, spotOf } from "./pictures.ts";
import type { Account } from "./types.ts";

interface File { name: string; mime: string; size: number; width: number | null; height: number | null; seconds: number | null; versions?: File[] }

export function judge(name: string, account: Pick<Account, "network" | "limits" | "cannot">, settled: Options, files: File[], words: { title: string; text: string }, clock: { now: number; timezone: string }): Look {
  const { network } = account;
  const media = settled.paper ? [] : files.map((f) => pictureFor(network, f, settled) as File);
  const seen = lookAt(name, network, settled, hasOf(settled.paper ? files : media), words, clock);
  // A PDF counts as a file. LinkedIn takes it alone.
  const plain = findProblems(name, limitsWith(network, account.limits, settled), { ...words, media });
  // The app can make a copy of a picture that the network takes. A moving GIF would stand still, so it is left alone.
  const refused = media.filter((m) => m.mime.startsWith("image/") && m.mime !== "image/gif" && !fits(spotOf(network, settled), m));
  const again: Hint[] = plain.filter((p) => refused.some((m) => p.includes(m.name))).map((p) => ({ say: p.replace(`${name}: `, ""), fix: { do: "fit", label: "Make it fit" } }));
  const missing = Object.entries(account.cannot).flatMap(([key, why]) => (settled[key] ? [`${name}: ${why}`] : []));
  const first = settled.story === true ? files[0] : undefined;
  const story = first && (pictureFor(network, first, { as: "story" }) as File);
  const edges: Hint[] = story?.width && story.height && story.width / story.height > 0.6 ? [{ say: "The story would have empty edges, because stories fill the whole phone.", fix: { do: "shape", label: "Make an upright version", shape: "story" } }] : [];
  return { problems: [...plain, ...seen.problems, ...missing], hints: [...again, ...seen.hints, ...edges] };
}
