/** Skills of one business. Only the owner writes, changes or deletes them. The assistant can read them. */
import { z } from "zod";
import { MOST_SKILLS, MOST_VERSIONS, type Skill, SKILL_ABOUT, SKILL_NAME, SKILL_TEXT, type SkillDraft, type SkillVersion } from "../shared/skills.ts";
import { audit, type Ctx, UserError } from "./context.ts";
import { all, one, run, transaction } from "./db.ts";
import { isZip, openZip, toText } from "./documents.ts";

export const skillInput = z.object({
  name: z.string().trim().min(1, "Give the skill a name.").max(SKILL_NAME, `The name can have ${SKILL_NAME} characters at most.`),
  about: z.string().trim().max(SKILL_ABOUT, `This can have ${SKILL_ABOUT} characters at most.`),
  text: z.string().trim().min(1, "Write what the assistant should do.").max(SKILL_TEXT, "A skill can have 30,000 characters at most. Shorten it."),
});

const COLUMNS = "id, name, about, text, updated_at AS updatedAt";
export const listSkills = (ctx: Ctx): Skill[] => all<Skill>(ctx.db, `SELECT ${COLUMNS} FROM skills ORDER BY name COLLATE NOCASE`);
export function getSkill(ctx: Ctx, id: number): Skill {
  const skill = one<Skill>(ctx.db, `SELECT ${COLUMNS} FROM skills WHERE id = ?`, id);
  if (!skill) throw new UserError("This skill no longer exists.", 404);
  return skill;
}

/** The newest first. */
export const skillVersions = (ctx: Ctx, id: number): SkillVersion[] => all<SkillVersion>(ctx.db, "SELECT id, name, about, text, until FROM skill_versions WHERE skill_id = ? ORDER BY id DESC", getSkill(ctx, id).id);

export const saveSkill = (ctx: Ctx, id: number | null, input: SkillDraft): Skill => transaction(ctx.db, () => writeSkill(ctx, id, input));
/** The same for somebody who has begun a transaction already. */
export function writeSkill(ctx: Ctx, id: number | null, input: SkillDraft): Skill {
  const old = id === null ? null : getSkill(ctx, id);
  if (old && old.name === input.name && old.about === input.about && old.text === input.text) return old;
  if (!old && one<{ n: number }>(ctx.db, "SELECT COUNT(*) n FROM skills")!.n >= MOST_SKILLS) throw new UserError(`You have ${MOST_SKILLS} skills. Delete one that you do not need first.`);
  if (one(ctx.db, "SELECT id FROM skills WHERE name = ? COLLATE NOCASE AND id IS NOT ?", input.name, id)) throw new UserError("There is a skill with this name already. Choose another name.");
  const now = ctx.now();
  const saved = old?.id ?? run(ctx.db, "INSERT INTO skills (name, about, text, created_at, updated_at) VALUES (?, ?, ?, ?, ?)", input.name, input.about, input.text, now, now).id;
  if (old) {
    run(ctx.db, "INSERT INTO skill_versions (skill_id, name, about, text, until) VALUES (?, ?, ?, ?, ?)", saved, old.name, old.about, old.text, now);
    run(ctx.db, "DELETE FROM skill_versions WHERE skill_id = ? AND id NOT IN (SELECT id FROM skill_versions WHERE skill_id = ? ORDER BY id DESC LIMIT ?)", saved, saved, MOST_VERSIONS);
    run(ctx.db, "UPDATE skills SET name = ?, about = ?, text = ?, updated_at = ? WHERE id = ?", input.name, input.about, input.text, now, saved);
  }
  audit(ctx, "user", "skill.saved", { id: saved });
  return getSkill(ctx, saved);
}

export function removeSkill(ctx: Ctx, id: number): void {
  getSkill(ctx, id);
  run(ctx.db, "DELETE FROM skills WHERE id = ?", id);
  audit(ctx, "user", "skill.deleted", { id });
}

/** The lines at the top of a skill file: "name: weekly-offer". A longer text can go on in the next lines, which are moved in. */
function readHead(head: string): Record<string, string> {
  const found: Record<string, string> = {};
  let key = "";
  for (const line of head.split("\n")) {
    const m = /^([\w-]+):\s*(.*)$/.exec(line);
    if (m) found[key = m[1]!.toLowerCase()] = /^[|>][+-]?$/.test(m[2]!) ? "" : m[2]!;
    else if (key && /^\s+\S/.test(line)) found[key] = `${found[key]} ${line.trim()}`.trim();
  }
  for (const [k, v] of Object.entries(found)) found[k] = v.trim().replace(/^"(.*)"$/s, (_, s: string) => s.replace(/\\(["\\])/g, "$1")).replace(/^'(.*)'$/s, (_, s: string) => s.replaceAll("''", "'"));
  return found;
}

/**
 * Reads a skill from a file: a text, the SKILL.md that Claude and Codex use, or a whole folder of it as a ZIP file.
 * It is only shown to the owner, who then saves it or not. Programs that come with it are never run, so they are left out.
 */
export function readSkillFile(name: string, bytes: Uint8Array): SkillDraft & { left: string[] } {
  let raw = "", left: string[] = [], called = name;
  if (isZip(bytes)) {
    const zip = openZip(bytes);
    const main = [...zip.keys()].filter((k) => /(^|\/)skill\.md$/i.test(k)).sort((a, b) => a.split("/").length - b.split("/").length)[0];
    if (!main) throw new UserError("There is no skill in this file. A skill has a file with the name SKILL.md.");
    raw = toText(zip.get(main)!());
    left = [...zip.keys()].filter((k) => k !== main && !k.endsWith("/") && !k.startsWith("__MACOSX")).map((k) => k.slice(main.lastIndexOf("/") + 1)).slice(0, 50);
    called = main.split("/").at(-2) ?? name;
  } else raw = toText(bytes);
  if (raw.includes("\u0000")) throw new UserError("This is not a skill. Choose a text file, a SKILL.md, or a ZIP file with a SKILL.md in it.");
  raw = raw.replace(/^\ufeff/, "").replace(/\r\n?/g, "\n");
  const top = /^\s*---[^\S\n]*\n([\s\S]*?)\n---[^\S\n]*(?:\n|$)/.exec(raw);
  const head = top ? readHead(top[1]!) : {};
  const text = raw.slice(top?.[0].length ?? 0).trim();
  if (!text) throw new UserError("This file is empty.");
  if (text.length > SKILL_TEXT) throw new UserError("This skill has more than 30,000 characters. Shorten it first.");
  const title = head.name || /^#\s+(.+)$/m.exec(text)?.[1] || called.replace(/\.\w+$/, "");
  const words = title.replace(/^[a-z0-9]+([-_][a-z0-9]+)*$/, (s) => s.replace(/[-_]/g, " ")).trim();
  return { name: `${words.slice(0, 1).toUpperCase()}${words.slice(1)}`.slice(0, SKILL_NAME).trim(), about: (head.description ?? "").slice(0, SKILL_ABOUT).trim(), text, left };
}
