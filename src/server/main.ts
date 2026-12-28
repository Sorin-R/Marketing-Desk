import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import tls from "node:tls";
import { fileURLToPath } from "node:url";
import { serve } from "@hono/node-server";
import { APP_NAME, APP_VERSION } from "../shared/app.ts";
import { AGAIN } from "../shared/update.ts";
import { Auth } from "./auth.ts";
import { openHub } from "./businesses.ts";
import { Desk } from "./desk.ts";
import { loadEnv } from "./env.ts";
import { createApp } from "./http.ts";
import { Moves } from "./move.ts";
import { readPlace } from "./place.ts";
import { ABOUT, keepDatabases, NEXT, writeLast } from "./swap.ts";
import { machineOf, Updates } from "./updates.ts";
import { Wifi } from "./wifi.ts";
import { printBeside, printed } from "./window.ts";

printBeside();

const env = loadEnv();
// Virus scanners and company networks sign secure connections again with their own certificate, which they install in the system.
// Browsers trust that list. Without it, Node.js refuses these connections, often only some of the time.
if (env.mode === "computer" && tls.setDefaultCACertificates) {
  tls.setDefaultCACertificates([...new Set([...tls.getCACertificates("default"), ...tls.getCACertificates("system")])]);
}
const hub = openHub(env);
const auth = new Auth(hub);
const desk = new Desk(hub);
const moves = new Moves(hub, auth, desk);
const wifi = new Wifi(hub);
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "../..");
const updates = new Updates(hub, machineOf(root, () => void stop(AGAIN)), desk.all);
const app = createApp({ hub, auth, desk, moves, wifi, updates, webDir: path.join(root, "dist") });

// A large video over a slow line needs more than the usual five minutes.
const server = serve({ fetch: app.fetch, port: env.port, hostname: env.host, serverOptions: { requestTimeout: 45 * 60_000 } }, (info) => {
  const url = env.publicUrl ?? `http://localhost:${info.port}`;
  console.log(`\n  ${APP_NAME} is running.\n\n  Open:  ${url}\n  Data:  ${env.dataDir}\n`);
  if (auth.setupCode) console.log(`  First start. Your setup code:  ${auth.setupCode}\n`);
  const place = readPlace(hub);
  if (place.at !== "here") console.log(`  This copy rests. ${"url" in place ? `Your server does the work: ${place.url}` : "Your computer does the work."}\n`);
  else if (env.mode === "computer") console.log("  Keep this window open. Closing it stops the app and its scheduled posts.\n");
  desk.start();
  moves.start();
  updates.start();
  void wifi.start(app.fetch, info.port).then(() => { for (const a of wifi.look().addresses) console.log(`  In your Wi-Fi:  ${a}\n`); });
  if (process.env.OPEN_BROWSER === "1") openBrowser(url);
});

server.on("error", (e: NodeJS.ErrnoException) => {
  if (e.code === "EADDRINUSE") {
    const url = `http://localhost:${env.port}`;
    console.error(`\n  Port ${env.port} is already in use. ${APP_NAME} may already be running: ${url}\n  To use another port, set PORT, for example PORT=4700.\n`);
    if (process.env.OPEN_BROWSER === "1") openBrowser(url);
  } else console.error(e);
  // The person has to read why it stopped.
  void printed().then(() => process.exit(1));
});

function openBrowser(url: string): void {
  const [command, args] = process.platform === "win32" ? ["explorer.exe", [url]] : process.platform === "darwin" ? ["open", [url]] : ["xdg-open", [url]];
  spawn(command as string, args as string[], { stdio: "ignore", detached: true }).on("error", () => undefined).unref();
}

// A mistake in one job in the background is written down. It must not end the app, because then no planned post would go out any more.
process.on("unhandledRejection", (e) => console.error("Unexpected:", e));

let stopping = false;
async function stop(code = 0): Promise<void> {
  if (stopping) return;
  stopping = true;
  server.close();
  void wifi.stop();
  updates.stop();
  // Let a post or letter that is being sent finish, so its result is known.
  await Promise.race([Promise.all([desk.stop(), moves.stop()]), new Promise((r) => setTimeout(r, 8_000))]);
  desk.close();
  if (code === AGAIN) {
    try {
      keepDatabases(env.dataDir);
    } catch (e) {
      // No update without a copy. Without this file the new version is left alone, and the old one starts again.
      fs.rmSync(path.join(root, NEXT, ABOUT), { force: true });
      writeLast(env.dataDir, { ok: false, from: APP_VERSION, to: "", said: "Your data could not be copied first, so nothing was changed. Is the disk full?" });
      console.error("Copying the data:", e);
    }
  }
  process.exit(code);
}
process.on("SIGINT", () => void stop());
process.on("SIGTERM", () => void stop());
