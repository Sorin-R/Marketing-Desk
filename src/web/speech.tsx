/** Speaking instead of typing, in the chat. The words come into the text field, and the owner sends them or not. */
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { MOST_SAID } from "../shared/sound.ts";
import { api, errorText } from "./api.ts";
import { Icon } from "./icons.tsx";
import { Link } from "./router.tsx";
import { showLength } from "./uploads.tsx";
import { type Recording, startRecording, toSpeech } from "./video/record.ts";

const WRONG: Record<string, string> = {
  NotFoundError: "No microphone was found. Connect one, or type your message.",
  NotReadableError: "The microphone is used by another program. Close that program, and try again.",
  NotAllowedError: "The browser may not use the microphone. Click the small sign to the left of the address at the top, allow the microphone, and try again.",
};
interface Trouble { text: string; settings?: boolean; /** What was said, if only writing it down did not work. */ again?: Blob }

export function useSpeech(onWords: (words: string) => void): { active: boolean; button: ReactNode; /** Stands in the bar while somebody speaks. */ status: ReactNode; trouble: ReactNode } {
  const [state, setState] = useState<"rest" | "asking" | "on" | "writing">("rest");
  const [how, setHow] = useState<{ name: string; perMinute: number } | null | undefined>(undefined);
  const [trouble, setTrouble] = useState<Trouble | null>(null);
  const [since, setSince] = useState(0);
  const [level, setLevel] = useState(0);
  const now = useRef<Recording | null>(null);
  /** Goes up when somebody cancels or leaves. What was begun before does not count any more. */
  const turn = useRef(0);
  const words = useRef(onWords);
  words.current = onWords;
  useEffect(() => void api.get<{ name: string; perMinute: number } | null>("/chats/voice").then(setHow, () => undefined), []);

  const cancel = useCallback(() => { turn.current++; now.current?.cancel(); now.current = null; setState("rest"); }, []);
  useEffect(() => () => { turn.current++; now.current?.cancel(); }, []);

  const write = async (from: () => Promise<Blob>) => {
    const mine = ++turn.current;
    let sound: Blob | undefined;
    setTrouble(null);
    setState("writing");
    try {
      sound = await from();
      if (mine !== turn.current) return;
      const form = new FormData();
      form.set("file", sound, "speech.wav");
      const { text } = await api.post<{ text: string }>("/chats/voice", form);
      if (mine !== turn.current) return;
      if (text) words.current(text);
      else setTrouble({ text: "No words were heard. Speak closer to the microphone, or type your message." });
    } catch (e) {
      if (mine === turn.current) setTrouble({ text: errorText(e), again: sound });
    }
    if (mine === turn.current) setState("rest");
  };
  const stop = () => {
    const r = now.current;
    now.current = null;
    if (r) void write(async () => toSpeech(await r.stop()));
  };
  const start = async () => {
    setTrouble(null);
    if (how === null) return setTrouble({ text: "Speaking needs an API key of OpenAI or Google Gemini. A ChatGPT plan cannot do it.", settings: true });
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") return setTrouble({ text: "Browsers allow the microphone only on a safe address: on the computer where the app runs, or through https. On a phone, press the microphone on its keyboard instead. It writes into this field too." });
    const mine = ++turn.current;
    setState("asking");
    try {
      const r = await startRecording();
      if (mine !== turn.current) return r.cancel();
      now.current = r;
      setSince(0);
      setState("on");
    } catch (e) {
      if (mine !== turn.current) return;
      setTrouble({ text: WRONG[(e as Error).name] ?? "The microphone could not be opened. Type your message instead." });
      setState("rest");
    }
  };
  const end = useRef(stop);
  end.current = stop;
  useEffect(() => {
    if (state !== "on") return;
    const begin = performance.now();
    const timer = setInterval(() => {
      const seconds = (performance.now() - begin) / 1000;
      setSince(seconds);
      setLevel(now.current?.level() ?? 0);
      if (seconds >= MOST_SAID) end.current();
    }, 100);
    return () => clearInterval(timer);
  }, [state]);
  const active = state !== "rest";
  useEffect(() => {
    if (!active) return;
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); cancel(); } };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, [active, cancel]);

  const cents = how ? ` ${how.name} writes it down. 10 minutes cost about ${Math.round(how.perMinute * 1000)} US cents.` : "";
  return {
    active,
    button: state === "on"
      ? <button type="button" className="icon-button mic on" aria-label="Stop, and write it down" title="Stop, and write it down" onClick={stop}><Icon name="check" /></button>
      : <button type="button" className="icon-button mic" aria-label="Speak instead of typing" title={`Speak instead of typing.${cents}`} disabled={active} onClick={() => void start()}>{active ? <span className="spinner" aria-hidden /> : <Icon name="mic" />}</button>,
    status: active && (
      <span className="recording speaking">
        {state === "on" && <span className="dot" aria-hidden />}
        <span role="status">{state === "on" ? "Listening" : state === "asking" ? "Opening the microphone…" : "Writing it down…"}</span>
        {state === "on" && <><span className="muted">{showLength(since)}</span><meter min={0} max={1} value={level} aria-label="How loud you are" /></>}
        <button type="button" className="button quiet" onClick={cancel}>Cancel</button>
      </span>
    ),
    trouble: trouble && (
      <p className="help warn-text speech-trouble" role="alert">
        <span>{trouble.text}{trouble.settings && <> <Link to="/settings">Add one in Settings</Link></>}</span>
        {trouble.again && <button type="button" className="button normal" onClick={() => { const sound = trouble.again!; void write(async () => sound); }}>Try again</button>}
        <button type="button" className="thing-off" aria-label="Close this note" onClick={() => setTrouble(null)}><Icon name="close" /></button>
      </p>
    ),
  };
}
