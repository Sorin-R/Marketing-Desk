/** Records the owner's voice, or takes it from a sound file, and makes it ready for a scene. Nothing leaves the computer but the finished sound. */
import { cleanVoice, MOST_SAID, wavOf } from "../../shared/sound.ts";
import { MOST_SPOKEN } from "../../shared/videos.ts";

const RATE = 48_000;

const REFUSED: Record<string, string> = {
  NotAllowedError: "The browser may not use the microphone. Click the small sign to the left of the address at the top, allow the microphone, and try again.",
  NotFoundError: "No microphone was found. Connect one, or record on your phone and choose the sound file here.",
  NotReadableError: "The microphone is used by another program. Close that program, and try again.",
};

export interface Recording {
  /** From 0 to 1, for a small sign that something is heard. */
  level(): number;
  stop(): Promise<Blob>;
  cancel(): void;
}

export async function startRecording(): Promise<Recording> {
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") throw new Error("Browsers record only on a safe address. Open the app through https, or on the computer where it runs. You can also choose a sound file.");
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  } catch (e) {
    // The name stays, so that another page can say it in its own words.
    const { name } = e as DOMException;
    throw Object.assign(new Error(REFUSED[name] ?? "The microphone could not be opened. You can also choose a sound file."), { name });
  }
  const room = new AudioContext();
  const ear = room.createAnalyser();
  ear.fftSize = 1024;
  room.createMediaStreamSource(stream).connect(ear);
  const wave = new Float32Array(ear.fftSize);
  const parts: Blob[] = [];
  const recorder = new MediaRecorder(stream);
  recorder.ondataavailable = (e) => { if (e.data.size) parts.push(e.data); };
  const close = () => {
    for (const t of stream.getTracks()) t.stop();
    if (room.state !== "closed") void room.close();
  };
  recorder.start(250);
  return {
    level() {
      ear.getFloatTimeDomainData(wave);
      return Math.min(1, Math.sqrt(wave.reduce((n, x) => n + x * x, 0) / wave.length) * 6);
    },
    stop: () => new Promise((done, failed) => {
      recorder.onstop = () => { close(); done(new Blob(parts, { type: recorder.mimeType })); };
      recorder.onerror = () => { close(); failed(new Error("The recording broke off. Try again.")); };
      if (recorder.state === "inactive") recorder.onstop(new Event("stop"));
      else recorder.stop();
    }),
    cancel() {
      recorder.onstop = null;
      if (recorder.state !== "inactive") recorder.stop();
      close();
    },
  };
}

/** Without the silence around the words, without the rumble of the table, and as loud as the other voices. */
export async function toVoice(from: Blob): Promise<Blob> {
  const clean = await cleaned(from, RATE);
  if (clean.length > MOST_SPOKEN * RATE) throw new Error(`A scene can have at most ${MOST_SPOKEN} seconds of your voice. Record each scene on its own.`);
  return new Blob([wavOf(clean, RATE)], { type: "audio/wav" });
}
/** Only for an AI that writes it down: small, and without the silence, which would cost money and make some models invent words. */
export async function toSpeech(from: Blob, most = MOST_SAID): Promise<Blob> {
  const rate = 16_000;
  return new Blob([wavOf((await cleaned(from, rate)).subarray(0, most * rate), rate)], { type: "audio/wav" });
}

async function cleaned(from: Blob, rate: number): Promise<Float32Array<ArrayBuffer>> {
  const sound = await new OfflineAudioContext(1, 1, rate).decodeAudioData(await from.arrayBuffer()).catch(() => null);
  if (!sound) throw new Error("This browser cannot play this file. Use MP3, M4A or WAV.");
  if (sound.duration > 600) throw new Error("This recording is very long. Record each scene on its own.");
  const room = new OfflineAudioContext(1, sound.length, rate);
  const node = room.createBufferSource(), low = room.createBiquadFilter();
  node.buffer = sound;
  low.type = "highpass";
  low.frequency.value = 80;
  node.connect(low).connect(room.destination);
  node.start();
  const clean = cleanVoice((await room.startRendering()).getChannelData(0), rate);
  if (!clean) throw new Error("Nothing was heard. Check the microphone, and speak closer to it.");
  return clean;
}
