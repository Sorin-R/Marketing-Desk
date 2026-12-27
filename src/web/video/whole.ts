/** Makes the finished film of a saved video, from its plan to the file in the app. The page of a video, the chat and the weekly plan all use it. */
import { timeline, type Video, videoProblems, voiceIn, voiceProblems, withoutVoice } from "../../shared/videos.ts";
import { api } from "../api.ts";
import { type Clips, openClip } from "./clips.ts";
import { loadPicture, type Pictures, versionFor } from "./draw.ts";
import { aimOf, makeVideo, whyNot } from "./make.ts";
import { openTrack } from "./music.ts";
import { openSound } from "./preview.tsx";

export interface Making {
  /** What is open on the page already. */
  pictures?: Pictures;
  clips?: Clips;
  /** After every step that changed the video, such as a new voice. */
  onVideo: (v: Video) => void;
  progress: (part: number) => void;
  stop: AbortSignal;
}

export async function makeWhole(video: Video, o: Making): Promise<Video> {
  let v = video;
  const cannot = await whyNot(aimOf(v.plan, 30));
  if (cannot) throw new Error(cannot);
  if (!v.plan.own && withoutVoice(v.plan, v.sounds).length) {
    const r = await api.post<{ video: Video; problem: string | null }>(`/videos/${v.id}/voice`, {});
    o.onVideo((v = r.video));
    if (r.problem) throw new Error(r.problem);
  }
  const { plan, sounds } = v;
  const line = timeline(plan, (s) => voiceIn(plan, s, sounds)?.seconds ?? 0);
  const wrong = videoProblems(plan, line.total, (p) => v.pictures.some((m) => m.id === p))[0] ?? voiceProblems(plan, sounds)[0];
  if (wrong) throw new Error(wrong);
  const mine: string[] = [];
  try {
    const pictures: Pictures = new Map(o.pictures), clips: Clips = new Map(o.clips);
    await Promise.all(v.pictures.map(async (m) => {
      if (m.mime.startsWith("video/")) {
        if (clips.has(m.id)) return;
        const clip = await openClip(m);
        mine.push(clip.url);
        clips.set(m.id, clip);
      } else if (!pictures.has(m.id)) pictures.set(m.id, await loadPicture(versionFor(m, plan)));
    }));
    const voices = new Map((await Promise.all(plan.scenes.map(async (s) => { const x = voiceIn(plan, s, sounds); return x ? [[s.id, await openSound(v.id, x.id)] as const] : []; }))).flat());
    const song = plan.music ? { buffer: await openTrack(plan.music.track), music: plan.music } : null;
    o.stop.throwIfAborted();
    const blob = await makeVideo(plan, line, pictures, clips, voices, song, o.progress, o.stop);
    o.stop.throwIfAborted();
    const form = new FormData();
    form.set("file", blob, "video.mp4");
    form.set("updatedAt", String(v.updatedAt));
    v = await api.post<Video>(`/videos/${v.id}/file`, form);
    o.onVideo(v);
    return v;
  } finally {
    for (const url of mine) URL.revokeObjectURL(url);
  }
}
