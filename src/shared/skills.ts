/** A skill: the owner's own instructions for one kind of job, which the assistant follows when it is asked to, or when it fits. */
export interface SkillDraft { name: string; /** When the assistant should use it. */ about: string; text: string }
export interface Skill extends SkillDraft { id: number; updatedAt: number }

export const SKILL_NAME = 60, SKILL_ABOUT = 1000, SKILL_TEXT = 30_000, MOST_SKILLS = 40;
/** Switched on in one chat, and earlier texts of one skill. */
export const MOST_ON = 5, MOST_VERSIONS = 10;

/** Skills whose name or text has what was typed. The ones whose name begins with it come first. */
export function findSkills<T extends SkillDraft>(list: T[], typed: string): T[] {
  const word = typed.trim().toLowerCase();
  const rank = (s: T) => { const name = s.name.toLowerCase(); return name.startsWith(word) ? 0 : name.includes(word) ? 1 : s.about.toLowerCase().includes(word) ? 2 : 3; };
  return list.map((s) => [rank(s), s] as const).filter(([r]) => r < 3).sort((a, b) => a[0] - b[0]).map(([, s]) => s);
}

/** An earlier text of a skill, kept when it was changed. */
export interface SkillVersion extends SkillDraft { id: number; /** Until then the skill said this. */ until: number }

/** What the assistant learnt in a chat, as a suggestion. "old": a newer one has taken its place. */
export interface SkillIdea {
  id: number;
  status: "waiting" | "saved" | "dropped" | "old";
  /** What is new, in the words of the assistant. */
  note: string;
  draft: SkillDraft;
  /** The skill that it changes, as it is now. null: it becomes a new one. */
  now: Skill | null;
  /** It was saved, and the version before can be brought back. */
  back: boolean;
}

/** The message that stands in the chat when the owner presses Save as skill. The app tells the assistant the rest. */
export const learnText = (name: string | null): string => (name === null ? "Look back over this chat, and save what worked as a new skill." : `Look back over this chat, and improve my skill “${name}” with what worked.`);
