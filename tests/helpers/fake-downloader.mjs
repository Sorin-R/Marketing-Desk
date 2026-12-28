// A pretended yt-dlp. It is started like the real one, writes down how, and answers from what the last part of the address says.
import fs from "node:fs";
import path from "node:path";

const [log, film, ...args] = process.argv.slice(2);
const target = args.at(-1), value = (name) => args[args.indexOf(name) + 1];
fs.appendFileSync(log, `${JSON.stringify({ args, env: Object.keys(process.env), cwd: process.cwd() })}\n`);
const fail = (text) => { process.stderr.write(`ERROR: ${text}\n`); process.exit(1); };
const DAY = 86_400;

if (target.startsWith("ytsearch")) {
  const words = target.slice(target.indexOf(":") + 1);
  if (words.includes("nothing")) { console.log(JSON.stringify({ entries: [] })); process.exit(0); }
  if (words.includes("slow")) await new Promise((r) => setTimeout(r, 20_000));
  if (words.includes("broken")) fail("[youtube:search] Unable to extract yt initial data; please report this issue");
  const channel = (name, id) => ({ channel: name, channel_url: `https://www.youtube.com/channel/UC${id.repeat(22)}`, uploader_url: `https://www.youtube.com/@${name.toLowerCase().replaceAll(" ", "")}` });
  const at = (days) => Math.round(Date.now() / 1000) - days * DAY;
  const films = [
    { id: "a1", title: `Three soups in ten minutes`, view_count: 48_200, duration: 58, timestamp: at(12), ...channel("Soup Lab", "a") },
    { id: "a2", title: `The mistake that everybody makes with stock`, view_count: 9_100, duration: 41, timestamp: at(30), ...channel("Soup Lab", "a") },
    { id: "b1", title: `A day in our kitchen`, view_count: 3_300, duration: 130, timestamp: at(4), ...channel("Leith Lunch Club", "b") },
    { id: "live", title: "Cooking live", view_count: 5, live_status: "is_live", ...channel("Soup Lab", "a") },
    { id: "none", title: null, view_count: 5 }, null,
    ...(words.includes("lunch") ? [{ id: "c1", title: "Cheap lunch ideas", view_count: null, duration: 65, timestamp: null, ...channel("Bowl Town", "c") }] : []),
  ].map((f) => f && { ...f, url: `https://www.youtube.com/watch?v=${f.id}` });
  console.log(JSON.stringify({ _type: "playlist", entries: films }));
  process.exit(0);
}

const dir = value("-P");
if (/signed-in/.test(target)) fail("[Instagram] abc: Requested content is not available, rate-limit reached or login required. Use --cookies for the authentication");
if (/sign-in-only/.test(target)) fail("[facebook] 12: This video is only available for registered users. Use --cookies-from-browser");
if (/gone/.test(target)) fail("[TikTok] 12: Video unavailable");
if (/unknown/.test(target)) fail(`Unsupported URL: ${target}`);
if (/too-long/.test(target)) process.exit(0);
if (/slow/.test(target)) { fs.writeFileSync(path.join(dir, "half.mp4.part"), "x"); await new Promise((r) => setTimeout(r, 20_000)); }
const apart = /apart/.test(target);
const about = {
  title: "Which soup is this? #soup", description: "Which soup is this? #soup Lunch for £4.90 until Friday.", uploader: "souphouse", uploader_id: "77", uploader_url: "https://www.tiktok.com/@souphouse", channel: "Soup House",
  channel_url: "https://www.tiktok.com/@MS4wLjABAAAA", timestamp: Math.round(Date.parse("2026-12-20T09:00:00Z") / 1000), upload_date: "20261220", duration: 24, webpage_url: target, view_count: 91_000, like_count: 4_200, comment_count: 31,
  ...(/instagram/.test(target) && { uploader: "The Ladle", uploader_url: null, channel: "the.ladle", channel_url: null, timestamp: null, title: "Video by the.ladle", description: null, view_count: null }),
  ...(/no-words/.test(target) && { title: "TikTok video #7047596209028074758", description: "" }),
  ...(/address/.test(target) && { title: "Before/after #soup", description: "Before/after #soup Book at https://souphouse.example/ Our chef cooks for you" }),
};
const files = apart ? [["avc1-137.mp4", { ext: "mp4", vcodec: "avc1.64", acodec: "none" }], ["none-140.m4a", { ext: "m4a", vcodec: "none", acodec: "mp4a.40.2" }]] : [["h264-1.mp4", { ext: "mp4", vcodec: "h264", acodec: "aac" }]];
for (const [name, more] of files) {
  const file = path.join(dir, name);
  if (film !== "-") fs.copyFileSync(film, file); else fs.writeFileSync(file, `${name} of ${target}`);
  console.log(JSON.stringify({ ...about, ...more, filepath: file }));
}
