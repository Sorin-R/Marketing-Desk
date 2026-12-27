/** Subtitles come in two forms that are nearly the same: SRT and WebVTT. */
const TIME = /^\s*((?:\d+:)?\d{1,2}:\d{2}[.,]\d{1,3})\s*-->\s*((?:\d+:)?\d{1,2}:\d{2}[.,]\d{1,3})/;

const srtTime = (t: string): string => {
  const [clock = "", rest = ""] = t.split(/[.,]/);
  const parts = clock.split(":");
  while (parts.length < 3) parts.unshift("00");
  return `${parts.map((p) => p.padStart(2, "0")).join(":")},${rest.padEnd(3, "0")}`;
};

export interface Caption { from: string; to: string; text: string }
/** Every line that is shown, with its times. Empty when this is no file with subtitles. */
export function captionsIn(file: string): Caption[] {
  const out: Caption[] = [];
  for (const block of file.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").split(/\n\s*\n/)) {
    const lines = block.split("\n");
    const at = lines.findIndex((l) => TIME.test(l));
    if (at < 0) continue;
    const [, from = "", to = ""] = TIME.exec(lines[at]!)!;
    const text = lines.slice(at + 1).join("\n").trim();
    if (text) out.push({ from: srtTime(from), to: srtTime(to), text });
  }
  return out;
}

/** Networks that take only SRT get a WebVTT file in that form. Signs that only WebVTT knows are left out. */
export const toSrt = (file: string): string =>
  captionsIn(file).map((c, i) => `${i + 1}\n${c.from} --> ${c.to}\n${c.text.replace(/<\/?(?:c|v|lang|ruby|rt|\d)[^>]*>/g, "")}\n`).join("\n");
