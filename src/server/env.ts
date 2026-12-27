import os from "node:os";
import path from "node:path";
import { DEFAULT_PORT } from "../shared/app.ts";

export interface Env {
  /** "computer": only this machine can open the app. "server": reachable from the network. */
  mode: "computer" | "server";
  port: number;
  host: string;
  dataDir: string;
  publicUrl: string | null;
  appSecret: string | null;
  /** Trust X-Forwarded-* headers. Only for use behind a reverse proxy such as Caddy. */
  trustProxy: boolean;
}

export function loadEnv(e: Record<string, string | undefined> = process.env): Env {
  const mode = e.APP_MODE === "server" ? "server" : "computer";
  const port = Number(e.PORT ?? DEFAULT_PORT);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error(`PORT is not a valid port: ${e.PORT}`);
  const publicUrl = e.PUBLIC_URL?.trim() ? new URL(e.PUBLIC_URL.trim()).origin : null;
  return {
    mode,
    port,
    host: e.HOST ?? (mode === "server" ? "0.0.0.0" : "127.0.0.1"),
    dataDir: path.resolve(e.DATA_DIR ?? path.join(os.homedir(), "MarketingDesk")),
    publicUrl,
    appSecret: e.APP_SECRET?.trim() || null,
    trustProxy: e.TRUST_PROXY === "1" || e.TRUST_PROXY === "true",
  };
}
