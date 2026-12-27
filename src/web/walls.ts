/** The backgrounds that come with the app. They are drawn here, so nothing is loaded from the internet. */
export type WallId = "orbit" | "neural" | "aurora" | "sunset" | "lagoon" | "plain";
/** `range` is its darkest and its lightest larger area. Text on glass must stay readable on both. */
interface Side { range: readonly [string, string]; draw: (glow: string) => string }

const W = 1600, H = 1000;
const blur = (id: string, by: number) => `<filter id="${id}" x="-40%" y="-40%" width="180%" height="180%"><feGaussianBlur stdDeviation="${by}"/></filter>`;
const fade = (id: string, stops: [number, string][]) => `<linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1">${stops.map(([at, c]) => `<stop offset="${at}" stop-color="${c}"/>`).join("")}</linearGradient>`;
const full = (fill: string) => `<rect width="${W}" height="${H}" fill="${fill}"/>`;

/** Always the same numbers, so the picture looks the same every time. */
function dice(seed: number) {
  return () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
}

/** Light in the chosen colour over a grid of points, and the paths of something that goes round. */
const orbit = (paper: string, glow: string, dot: string, line: string) => {
  const light = (id: string, x: number, y: number, r: number, strong: number) => `<radialGradient id="${id}" gradientUnits="userSpaceOnUse" cx="${x}" cy="${y}" r="${r}"><stop offset="0" stop-color="${glow}" stop-opacity="${strong}"/><stop offset="1" stop-color="${glow}" stop-opacity="0"/></radialGradient>`;
  const rings = [170, 290, 430, 590, 780].map((r, i) => `<circle cx="1290" cy="90" r="${r}" stroke-opacity="${(0.9 - i * 0.15).toFixed(2)}"${i % 2 ? ' stroke-dasharray="2 9"' : ""}/>`).join("");
  return `<defs>${light("a", 1290, 90, 860, 1)}${light("c", 60, 980, 760, 0.8)}<pattern id="p" width="26" height="26" patternUnits="userSpaceOnUse"><circle cx="13" cy="13" r="1" fill="${dot}"/></pattern></defs>${full(paper)}${full("url(#a)")}${full("url(#c)")}${full("url(#p)")}<g fill="none" stroke="${line}" stroke-width="1.2">${rings}</g><g fill="${line}"><circle cx="1120" cy="90" r="5"/><circle cx="1085" cy="294" r="6"/><circle cx="700" cy="100" r="5"/></g>`;
};

function neural(paper: string, line: string, dot: string, light: string): string {
  const next = dice(7);
  const points = Array.from({ length: 120 }, (_, i) => ({ x: ((i % 15) + 0.15 + next() * 0.9) * (W / 14.5) - 40, y: (Math.floor(i / 15) + 0.1 + next() * 0.9) * (H / 7.6) - 40, r: 1.6 + next() * 3.4 }));
  let lines = "";
  for (const [i, a] of points.entries()) for (const b of points.slice(i + 1)) if (Math.hypot(a.x - b.x, a.y - b.y) < 158) lines += `M${a.x.toFixed()} ${a.y.toFixed()}L${b.x.toFixed()} ${b.y.toFixed()}`;
  return `${full(paper)}<path d="${lines}" stroke="${line}" stroke-width="1.2" fill="none"/>${points.map((p, i) => `<circle cx="${p.x.toFixed()}" cy="${p.y.toFixed()}" r="${p.r.toFixed(1)}" fill="${i % 9 === 4 ? light : dot}"/>`).join("")}`;
}
/** Curtains of light that hang from the sky. */
const aurora = (top: string, low: string, bands: [string, string, string, string], strong: number) => `<defs>${fade("s", [[0, top], [1, low]])}${blur("b", 46)}</defs>${full("url(#s)")}<g filter="url(#b)" opacity="${strong}">
<path d="M-100 620C180 380 420 700 700 470S1240 250 1720 420V250C1300 60 1000 330 720 300S260 170-100 380z" fill="${bands[0]}"/>
<path d="M-100 800C260 640 520 840 860 640S1380 520 1720 640V500C1380 360 1140 520 860 540S320 520-100 660z" fill="${bands[1]}"/>
<path d="M300 130C620 40 900 230 1180 120S1560 40 1720 110V-80H300z" fill="${bands[2]}"/>
<path d="M-100 190C80 60 260 230 420 120V-80H-100z" fill="${bands[3]}"/></g>`;
const sunset = (sky: [number, string][], sun: string, hills: [string, string, string], glow: number) => `<defs>${fade("s", sky)}${blur("b", 90)}</defs>${full("url(#s)")}
<circle cx="1090" cy="640" r="250" fill="${sun}" opacity="${glow}" filter="url(#b)"/><circle cx="1090" cy="640" r="82" fill="${sun}"/>
<path d="M0 720C220 640 380 700 560 660S900 610 1120 680 1440 640 1600 690V1000H0z" fill="${hills[0]}"/>
<path d="M0 800C180 760 360 830 620 770S1060 740 1260 800 1480 780 1600 760V1000H0z" fill="${hills[1]}"/>
<path d="M0 900C260 840 480 910 760 870S1300 850 1600 910V1000H0z" fill="${hills[2]}"/>`;
const lagoon = (c: [string, string, string, string, string, string]) => full(c[0]) + c.slice(1).map((fill, i) => {
  const y = 190 + i * 165, d = i % 2 ? 1 : -1;
  return `<path d="M0 ${y}C200 ${y - 70 * d} 380 ${y + 80 * d} 640 ${y}S1080 ${y - 90 * d} 1290 ${y + 10}S1500 ${y + 60 * d} 1600 ${y - 20}V1000H0z" fill="${fill}"/>`;
}).join("");

/** tinted: its light has the colour that the owner chose, so `range` only knows the paper. */
export const WALLS: { id: WallId; name: string; tinted?: true; light: Side; dark: Side }[] = [
  {
    id: "orbit", name: "Orbit", tinted: true,
    light: { range: ["#eef2f5", "#f4f7f9"], draw: (glow) => orbit("#f1f5f7", glow, "#c3ced6", "#aab9c4") },
    dark: { range: ["#06090c", "#0b1014"], draw: (glow) => orbit("#080c0f", glow, "#25323a", "#35505a") },
  },
  {
    id: "neural", name: "Neural",
    light: { range: ["#c3cfe0", "#f2f5f9"], draw: () => neural("#eef2f7", "#bccadd", "#8ba1c0", "#d58b52") },
    dark: { range: ["#0b1220", "#2f4a70"], draw: () => neural("#0c1322", "#28405f", "#5f8fc4", "#e0a05c") },
  },
  {
    id: "aurora", name: "Aurora",
    light: { range: ["#a5d9c8", "#f2f6f8"], draw: () => aurora("#eef3f8", "#f4f7f4", ["#a5dcc8", "#b3dcec", "#cfd3f3", "#dcf0d8"], 0.9) },
    dark: { range: ["#050d16", "#3f8d86"], draw: () => aurora("#050d18", "#0a1c22", ["#22806a", "#1f6b86", "#3f4c96", "#2c7a4c"], 0.88) },
  },
  {
    id: "sunset", name: "Sunset",
    light: { range: ["#d99f86", "#faf0ea"], draw: () => sunset([[0, "#e9e6f1"], [0.42, "#f7e3da"], [0.68, "#f8cfae"]], "#fbe6c4", ["#ecbf9f", "#e4ae93", "#d99f86"], 0.9) },
    dark: { range: ["#0d0812", "#a35a34"], draw: () => sunset([[0, "#17122e"], [0.4, "#43203f"], [0.66, "#96452f"]], "#d9833f", ["#33182a", "#22101f", "#130a14"], 0.55) },
  },
  {
    id: "lagoon", name: "Lagoon",
    light: { range: ["#8fcad0", "#f0f8f8"], draw: () => lagoon(["#edf7f7", "#dcf0f0", "#c8e7e8", "#b4dde0", "#a1d4d8", "#8fcad0"]) },
    dark: { range: ["#041a21", "#1f7580"], draw: () => lagoon(["#1b6a74", "#155863", "#104751", "#0b3741", "#072831", "#041a21"]) },
  },
  { id: "plain", name: "Plain", light: { range: ["#ecefee", "#f4f6f5"], draw: () => "" }, dark: { range: ["#0c0f0e", "#121615"], draw: () => "" } },
];

/** As a value for CSS. */
export function wallImage(id: WallId, shade: "light" | "dark", glow: string): string {
  const drawn = WALLS.find((w) => w.id === id)![shade].draw(glow);
  if (!drawn) return "none";
  return `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid slice">${drawn.replaceAll("\n", "")}</svg>`)}")`;
}
