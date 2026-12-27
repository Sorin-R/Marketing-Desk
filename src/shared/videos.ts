/** Short videos made of pictures: what the server, the preview and the finished video agree on. */
import type { Shape } from "./pictures.ts";
import type { MediaItem } from "./types.ts";

export type Frame = Extract<Shape, "story" | "square" | "wide">;
/** Sizes that every network with videos takes. */
export const FRAMES: { id: Frame; name: string; ratio: string; width: number; height: number; goodFor: string }[] = [
  { id: "story", name: "Upright", ratio: "9:16", width: 1080, height: 1920, goodFor: "TikTok, Instagram and Facebook reels, YouTube Shorts" },
  { id: "square", name: "Square", ratio: "1:1", width: 1080, height: 1080, goodFor: "LinkedIn, X, Facebook" },
  { id: "wide", name: "Wide", ratio: "16:9", width: 1920, height: 1080, goodFor: "YouTube, websites" },
];
export const FRAME_IDS = FRAMES.map((f) => f.id) as [Frame, ...Frame[]];
export const frame = (id: Frame) => FRAMES.find((f) => f.id === id)!;

/** How the words stand on the picture. */
export const WORD_LOOKS = { panel: "On a coloured panel", clear: "White, on the picture", band: "On a coloured band" } as const;
export type WordLook = keyof typeof WORD_LOOKS;
export const PLACES = { bottom: "Lower part", middle: "Middle", top: "Upper part" } as const;
export type Place = keyof typeof PLACES;
export const FITS = { auto: "Let the app choose", fill: "Fill the screen", whole: "Show the whole picture" } as const;
export type Fit = keyof typeof FITS;

export const TONES = { friendly: "Friendly", calm: "Calm", lively: "Lively", serious: "Serious" } as const;
export type Tone = keyof typeof TONES;

/** Which part of a film a scene shows. */
export interface Clip {
  /** In seconds from the start of the film. */
  from: number;
  length: number;
  /** Whether people hear the film itself. It gets quieter while the voice speaks. */
  sound: boolean;
}
export interface Scene {
  /** Stays the same while the scene is edited. */
  id: string;
  /** The last card with the call to action has no big picture. Its picture is the logo. */
  kind: "picture" | "end";
  picture: number | null;
  /** Only when "picture" is a film. */
  clip?: Clip;
  /** What a new picture for this scene could show. */
  idea: string;
  /** Words on the screen. */
  text: string;
  /** A second, smaller line. Only on the last card. */
  small: string;
  /** What the voice says. */
  say: string;
  /** null: as long as people need to read it, and as the voice needs. */
  seconds: number | null;
  fit: Fit;
}
/** Music that the owner added. */
export interface Track { id: number; name: string; seconds: number; size: number }
export const LOUDNESS = { soft: "Quiet", medium: "Medium", strong: "Loud" } as const;
export type Loudness = keyof typeof LOUDNESS;
export const LOUD: Record<Loudness, number> = { soft: 0.5, medium: 1, strong: 1.8 };
/** Music under a video. */
export interface Music {
  track: number;
  /** Which second of the music comes first. */
  from: number;
  loud: Loudness;
}
export interface VideoPlan {
  frame: Frame;
  look: WordLook;
  place: Place;
  /** "#0d6b54" */
  colour: string;
  /** Whether somebody speaks. */
  voice: boolean;
  /** Which voice, for example "openai:marin". Empty: the usual one. */
  speaker: string;
  tone: Tone;
  /** Tells people that a computer speaks. OpenAI requires that people are told. */
  notice: string;
  scenes: Scene[];
  /** The owner speaks, and not a computer. Only with "voice". */
  own?: boolean;
  music?: Music;
}

export const MOST_SCENES = 12;
export const LONGEST = 90;
/** Instagram and TikTok take nothing shorter. */
export const SHORTEST = 3;
export const MOST_WORDS = 160;
export const MOST_SAID = 400;
/** In seconds, for one scene. */
export const MOST_SPOKEN = 60;
export const MOST_TRACK = 30_000_000;
export const LONGEST_TRACK = 900;
export const FPS = 30;
/** A film without a cut starts with this much of itself. */
export const FIRST_CUT = 30;
export const SHORTEST_CUT = 0.5;
/** So loud is a film while somebody speaks. */
export const UNDER_VOICE = 0.25;
export const firstCut = (seconds: number, most = FIRST_CUT): Clip => ({ from: 0, length: Math.max(SHORTEST_CUT, Math.floor(Math.min(seconds, most) * 10) / 10), sound: true });

/** One scene melts into the next one. */
export const MELT = 0.4;
/** The voice starts a little after the picture. */
export const BREATH = 0.3;

export const emptyScene = (id: string, more: Partial<Scene> = {}): Scene => ({ id, kind: "picture", picture: null, idea: "", text: "", small: "", say: "", seconds: null, fit: "auto", ...more });
export const EMPTY_PLAN: VideoPlan = { frame: "story", look: "panel", place: "bottom", colour: "#0d6b54", voice: false, speaker: "", tone: "friendly", notice: "AI voice", scenes: [] };

/** Writing without spaces between the words. */
const DENSE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/gu;
/** Words as people read them. Five signs of a dense script count as two words. */
export const wordCount = (text: string): number => (text.replace(DENSE, " ").match(/[\p{L}\p{N}]+(?:['’.,:-][\p{L}\p{N}]+)*/gu)?.length ?? 0) + ((text.match(DENSE)?.length ?? 0) * 2) / 5;

/** About how long a voice needs. A real one said 68 English words in 20.6 seconds. Other languages are a little slower. */
export const sayingTime = (say: string): number => (say.trim() ? 0.3 + wordCount(say) / 3 : 0);
/** So many words fit into a scene of about four seconds. */
export const WORDS_TO_SAY = 10;

/** A web address as people write it on a sign. */
export const plainAddress = (text: string): string => text.trim().replace(/\bhttps?:\/\/(?:www\.)?(?=\S)/gi, "").replace(/(\.\p{L}{2,}(?:\/\S*?)?)\/(?=\s|$)/gu, "$1");

/** How long a scene stays. The voice is never cut off, whatever the owner typed. */
export function sceneTime(s: Scene, spoken: number): number {
  const voice = spoken > 0 ? BREATH + spoken + 0.4 : 0;
  // The owner cut the film on purpose. When the voice needs longer, the last picture stands still.
  if (s.clip) return Math.max(s.clip.length, voice);
  const reading = Math.min(8, Math.max(SHORTEST, 1.2 + 0.36 * wordCount(`${s.text} ${s.small}`)));
  return Math.max(s.seconds ?? reading, voice);
}

export interface Timed { scene: Scene; start: number; length: number }
/** When each scene starts. `spoken` gives the seconds of its voice. */
export function timeline(plan: Pick<VideoPlan, "voice" | "scenes">, spoken: (s: Scene) => number): { scenes: Timed[]; total: number } {
  let at = 0;
  const scenes = plan.scenes.map((scene) => {
    const length = Math.round(sceneTime(scene, plan.voice ? spoken(scene) : 0) * FPS) / FPS;
    const one = { scene, start: at, length };
    at += length;
    return one;
  });
  return { scenes, total: at };
}

const nameOf = (plan: VideoPlan, s: Scene) => (s.kind === "end" ? "The last card" : `Scene ${plan.scenes.indexOf(s) + 1}`);
/** What stands in the way of this video, in plain words. */
export function videoProblems(plan: VideoPlan, total: number, has: (picture: number) => boolean): string[] {
  const out: string[] = [];
  if (!plan.scenes.length) return ["Add at least one scene."];
  plan.scenes.forEach((s) => {
    const name = nameOf(plan, s);
    if (s.picture !== null && !has(s.picture)) out.push(`${name}: its ${s.clip ? "video" : "picture"} was deleted. Choose another one.`);
    else if (s.picture === null && !s.text.trim() && !(s.kind === "end" && s.small.trim())) out.push(`${name} is empty. Give it a picture or some words${s.kind === "end" ? ", or remove it" : ""}.`);
  });
  if (total > LONGEST) out.push(`The video would be ${Math.ceil(total)} seconds long. The longest is ${LONGEST} seconds, so make it shorter.`);
  else if (total < SHORTEST) out.push(`The video would be shorter than ${SHORTEST} seconds. Networks do not take that.`);
  return out;
}

/** Switches the voice on. As long as nobody wrote words for it, it reads what is on the screen. */
export function letSpeak(plan: VideoPlan): VideoPlan {
  const written = plan.scenes.some((s) => s.say.trim());
  return { ...plan, voice: true, scenes: written ? plan.scenes : plan.scenes.map((s) => ({ ...s, say: s.text.replace(/\s*\n\s*/g, " ").trim() })) };
}

/** Everything that people read or hear in it. */
export const videoWords = (plan: VideoPlan): string => plan.scenes.flatMap((s) => [s.text, s.small, plan.voice ? s.say : ""]).map((t) => t.trim()).filter(Boolean).join("\n");

/** For people who cannot see the video, like the description of a picture. */
export function describeVideo(plan: VideoPlan): string {
  const words = plan.scenes.flatMap((s) => [s.text, s.small]).map((t) => t.trim().replace(/\s+/g, " ")).filter(Boolean);
  return words.length ? `A short video. On the screen: ${words.map((w) => (/[.!?…。！？]$/.test(w) ? w : `${w}.`)).join(" ")}`.slice(0, 1000) : "A short video.";
}

/** A colour on which these words can be read: black or white. */
export function inkOn(colour: string): "#ffffff" | "#111111" {
  const [r = 0, g = 0, b = 0] = (/^#[0-9a-f]{6}$/i.exec(colour)?.[0].slice(1).match(/../g) ?? []).map((x) => {
    const c = parseInt(x, 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  const light = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return 1.05 / (light + 0.05) >= (light + 0.05) / 0.056 ? "#ffffff" : "#111111";
}

/** A way to compare what a voice said with what it should have said. Signs and capital letters make no sound. */
const heard = (text: string) => text.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
export function saidAsWritten(written: string, said: string): boolean {
  const a = heard(written).split(" "), b = heard(said).split(" ");
  if (a.join("") === b.join("")) return true;
  // The same words in the same order, apart from a few: "15 %" can come back as "fifteen percent".
  let row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next.push(Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1)));
    row = next;
  }
  return /\p{N}/u.test(written) && row[b.length]! <= Math.max(2, Math.ceil(a.length * 0.25));
}

/** Everything on which a recorded voice depends. While this stays the same, the voice does not have to be paid again. */
export const soundKey = (plan: Pick<VideoPlan, "speaker" | "tone">, say: string): string => JSON.stringify([say.trim(), plan.speaker, plan.tone]);

/** Under which name the voice of a scene is kept. null when nobody speaks there. */
export const voiceKey = (plan: Pick<VideoPlan, "speaker" | "tone" | "voice" | "own">, s: Pick<Scene, "id" | "say">): string | null =>
  !plan.voice ? null : plan.own ? `own:${s.id}` : s.say.trim() ? soundKey(plan, s.say) : null;
/** The voice of a scene, if it was recorded already. */
export function voiceIn<T extends { key: string }>(plan: VideoPlan, s: Scene, sounds: T[]): T | undefined {
  const key = voiceKey(plan, s);
  return key === null ? undefined : sounds.find((x) => x.key === key);
}
/** Scenes in which somebody should speak, but no voice is there yet. */
export const withoutVoice = (plan: VideoPlan, sounds: { key: string }[]): Scene[] => (plan.voice ? plan.scenes.filter((s) => s.say.trim() && !voiceIn(plan, s, sounds)) : []);
/** What the owner still has to say, in plain words. A computer voice is made together with the video, so it stands in nobody's way. */
export const voiceProblems = (plan: VideoPlan, sounds: { key: string }[]): string[] =>
  plan.own ? withoutVoice(plan, sounds).map((s) => `${nameOf(plan, s)}: record what you say, or empty the field “What you say”.`) : [];

/** Something that the voice has spoken already. */
export interface Sound {
  id: number;
  /** See soundKey. */
  key: string;
  seconds: number;
  /** What the AI says that it said, when that is not quite what stands there. */
  differs: string | null;
}
export interface Speaker { id: string; about: string }
/** The voices of one AI service. */
export interface VoiceSetup {
  provider: string;
  label: string;
  speakers: Speaker[];
  /** Dollars for a minute, roughly. */
  perMinute: number;
}

export interface Video {
  id: number;
  title: string;
  plan: VideoPlan;
  /** Pictures of the scenes that still exist. */
  pictures: MediaItem[];
  sounds: Sound[];
  /** The finished video, and whether something was changed since. */
  file: MediaItem | null;
  fresh: boolean;
  /** The post for which it was started, if it can still be changed. */
  post: { id: number; title: string } | null;
  /** In how many posts the finished video is. */
  posts: number;
  /** Dollars for the voice so far. */
  cost: number;
  updatedAt: number;
}
export type VideoCard = Pick<Video, "id" | "title" | "file" | "fresh" | "posts" | "updatedAt"> & { cover: MediaItem | null; scenes: number };
