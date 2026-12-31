/** Writes docs/how-to.md, the page Help of the app for people who read it on GitHub: npm run how-to */
import fs from "node:fs";
import { pathToFileURL } from "node:url";
import { PARTS, type Topic } from "../src/web/help/topics.ts";

export function howTo(): string {
  const numbers = new Map(PARTS.flatMap((p) => p.topics).map((t, i) => [t.id, i + 1]));
  const say = (text: string) => text.replaceAll("<", "&lt;").replace(/~(.+?)~/g, "`$1`").replace(/\{([\w-]+)\}/g, (_, id: string) => `[${numbers.get(id)}](#${id})`);
  const topic = (t: Topic) => [
    `<a id="${t.id}"></a>`,
    `### ${numbers.get(t.id)}. ${t.title}`,
    say(t.what),
    t.needs && `*Cost and needs:* ${say(t.needs)}`,
    t.care && `> **Careful:** ${say(t.care)}`,
    t.steps.map((s, i) => `${i + 1}. ${say(s)}`).join("\n"),
    t.picture && `<img src="../src/web/help/img/${t.id}.webp" alt="${t.picture.shows.replaceAll('"', "&quot;")}" width="${Math.min(t.picture.width, 760)}">`,
    t.see && `*You should see:* ${say(t.see)}`,
    t.know && `*Good to know:* ${say(t.know)}`,
    "[Back to the contents](#contents)",
  ].filter(Boolean).join("\n\n");
  return `${[
    "<!-- Made from src/web/help/topics.ts by npm run how-to. Change it there. -->",
    "# How to use Marketing Desk",
    `Every step from installing to publishing: ${numbers.size} topics, with pictures. The same guide is in the app, on the page **Help**, where you can also search it.`,
    "Words in **bold** are buttons and names on the screen. Words `like this` are for you to type. In the pictures, an orange frame shows the important button. The business in them is invented.",
    '<a id="contents"></a>',
    "## Contents",
    ...PARTS.map((p) => `**${p.title}**\n\n${p.topics.map((t) => `${numbers.get(t.id)}. [${t.title}](#${t.id})`).join("\n")}`),
    ...PARTS.flatMap((p) => [`## ${p.title}`, say(p.about), ...p.topics.map(topic)]),
  ].join("\n\n")}\n`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) fs.writeFileSync("docs/how-to.md", howTo());
