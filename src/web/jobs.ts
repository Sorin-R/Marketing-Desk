/** The words on the tiles of Home: what the app looks after, and how that is going. */
import type { Job, JobId } from "../shared/watch.ts";
import { showLocal, showMoment } from "./format.ts";
import type { IconName } from "./icons.tsx";

/** busy: it works right now. calls: something waits for the owner. */
export type JobState = "busy" | "calls" | "on" | "off";
export interface JobWords { state: JobState; big: string; small: string }

export const JOB_PAGES: Record<JobId, [name: string, to: string, icon: IconName]> = {
  publish: ["Publishing", "/calendar", "calendar"],
  plan: ["Weekly plan", "/plan", "plan"],
  inbox: ["Comments", "/inbox", "inbox"],
  results: ["Results", "/metrics", "metrics"],
  competitors: ["Competitors", "/competitors", "competitors"],
};

export function ago(at: number, now: number): string {
  const minutes = Math.floor((now - at) / 60_000);
  if (minutes < 2) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  return minutes < 24 * 60 ? `${Math.floor(minutes / 60)} h ago` : showMoment(at);
}
const many = (n: number, one: string, more: string) => `${n.toLocaleString()} ${n === 1 ? one : more}`;

export function wordsFor(job: Job, now: number, paused: boolean): JobWords {
  const { busy, last, next, count, on } = job;
  const looked = last === null ? "" : `Looked ${ago(last, now)}`;
  if (busy) return { state: "busy", big: "Working", small: busy };
  switch (job.id) {
    case "publish":
      if (paused) return { state: "off", big: "Stopped", small: count ? `${many(count, "post waits", "posts wait")}` : "Nothing goes out" };
      if (next) return { state: "on", big: showLocal(next), small: count === 1 ? "The next post" : `The next of ${count.toLocaleString()} posts` };
      return on ? { state: "off", big: "Nothing planned", small: last === null ? "No post went out yet" : `Last post ${ago(last, now)}` } : { state: "off", big: "No channel yet", small: "Connect one to begin" };
    case "plan":
      if (count) return { state: "calls", big: many(count, "draft ready", "drafts ready"), small: next ? `Next plan ${showLocal(next, { weekday: "short", day: "numeric", month: "short" })}` : "For your yes" };
      return next ? { state: "on", big: showLocal(next), small: "The next plan" } : { state: "off", big: "Switched off", small: "It can plan every week" };
    case "inbox":
      if (!on) return { state: "off", big: "Not reading yet", small: "Needs a channel with comments" };
      return count ? { state: "calls", big: `${count.toLocaleString()} waiting`, small: looked } : { state: "on", big: "All answered", small: looked };
    case "results":
      return last === null ? { state: "off", big: "No numbers yet", small: "They come after the first post" } : { state: "on", big: many(count, "post", "posts"), small: `Numbers read ${ago(last, now)}` };
    case "competitors":
      if (count) return { state: "calls", big: many(count, "thing to know", "things to know"), small: looked };
      return on ? { state: "on", big: "Nothing important", small: looked || "The first look comes soon" } : { state: "off", big: "None yet", small: "The app can find some" };
  }
}
