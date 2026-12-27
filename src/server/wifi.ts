import type http from "node:http";
import os from "node:os";
import { serve } from "@hono/node-server";
import type { WifiView } from "../shared/types.ts";
import { audit, type Hub, UserError } from "./context.ts";
import { one, run } from "./db.ts";
import { isPublicAddress } from "./page.ts";
import { readPlace } from "./place.ts";

/** Addresses that exist only inside a home or an office. */
const HOME = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/;
/** Networks that programs make inside this computer, and tunnels to somewhere else. No other device at home is in them. */
const NOT_WIFI = /vethernet|virtual|vmware|vmnet|vboxnet|docker|podman|tailscale|zerotier|wireguard|nordlynx|hamachi|vpn|^(br-|veth|virbr|cni|lxc|utun|tun|tap|wg|zt|ppp|ipsec)/i;

type Networks = ReturnType<typeof os.networkInterfaces>;
type Fetch = Parameters<typeof serve>[0]["fetch"];
interface Listening { fetch: Fetch; port: number }

export const homeAddresses = (networks: Networks): string[] =>
  Object.entries(networks).flatMap(([name, list]) => (NOT_WIFI.test(name) ? [] : (list ?? []).filter((a) => a.family === "IPv4" && !a.internal && HOME.test(a.address)).map((a) => a.address)));

/**
 * Lets other devices in the same Wi-Fi open the app, when the owner wants that. The app itself keeps listening only to this computer.
 * This adds a second entrance at the computer's own address in the Wi-Fi, so with the switch off, nothing is there to knock at.
 */
export class Wifi {
  #hub: Hub;
  #addresses: () => string[];
  #app: Listening | null = null;
  #open = new Map<string, http.Server>();
  #problem: string | null = null;
  #seen: number | null = null;
  #timer: NodeJS.Timeout | undefined;
  #turn: Promise<void> = Promise.resolve();

  constructor(hub: Hub, addresses = () => homeAddresses(os.networkInterfaces())) {
    this.#hub = hub;
    this.#addresses = addresses;
  }

  /** To be called when the app itself is running, with its port. */
  async start(fetch: Fetch, port: number): Promise<void> {
    if (this.#hub.env.mode !== "computer") return;
    this.#app = { fetch, port };
    // The router may give this computer another address at any time, and a laptop moves between networks.
    this.#timer = setInterval(() => void this.refresh(), 20_000).unref();
    await this.refresh();
  }

  async stop(): Promise<void> {
    clearInterval(this.#timer);
    this.#app = null;
    await this.refresh();
  }

  /** A folder that was copied to another computer does not open that one too. */
  #wanted(): boolean {
    const row = one<{ value: string }>(this.#hub.db, "SELECT value FROM settings WHERE key = 'wifi'");
    return !!row && (JSON.parse(row.value) as { computer: string }).computer === os.hostname();
  }

  async set(on: boolean): Promise<WifiView> {
    if (!this.#app) throw new UserError(this.#hub.env.mode === "server" ? "A server can be opened from everywhere already." : "This copy of the app opens only on this computer.", 409);
    if (on !== this.#wanted()) {
      if (on) run(this.#hub.db, "INSERT INTO settings VALUES ('wifi', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", JSON.stringify({ computer: os.hostname() }));
      else run(this.#hub.db, "DELETE FROM settings WHERE key = 'wifi'");
      this.#seen = null;
      audit(this.#hub, "user", on ? "wifi.on" : "wifi.off");
    }
    await this.refresh();
    return this.look();
  }

  look(): WifiView {
    const on = !!this.#app && this.#wanted();
    return {
      on, addresses: [...this.#open.keys()].map((a) => `http://${a}:${this.#app?.port}`), seen: this.#seen,
      problem: !on || this.#open.size ? null : (this.#problem ?? "This computer is not in a home or office network right now. Connect it to your Wi-Fi."),
    };
  }

  /** Whether a browser may use this name for the app. Only the numbers count: a website could point a name of its own at them. */
  knows = (host: string): boolean => this.#open.has(host);

  /** Opens and closes entrances until they fit the switch and the network. One after the other, so that two changes cannot get in each other's way. */
  refresh(): Promise<void> {
    return (this.#turn = this.#turn.then(() => this.#adjust()).catch((e: unknown) => console.error("Wi-Fi:", e)));
  }

  async #adjust(): Promise<void> {
    const app = this.#app;
    // After a move, the work is done at another place, and there is nothing to use here.
    const wanted = app && this.#wanted() && readPlace(this.#hub).at === "here" ? this.#addresses() : [];
    for (const [address, server] of this.#open) {
      if (wanted.includes(address)) continue;
      this.#open.delete(address);
      server.close();
      // The device that switched it off still gets its answer. A page that stays open would hold the connection for a long time.
      setTimeout(() => server.closeAllConnections(), app ? 1_000 : 0).unref();
    }
    this.#problem = null;
    for (const address of wanted) if (app && !this.#open.has(address)) await this.#listen(address, app);
  }

  #listen(address: string, app: Listening): Promise<void> {
    const server = serve({ fetch: app.fetch, port: app.port, hostname: address, serverOptions: { requestTimeout: 45 * 60_000 } }) as http.Server;
    server.on("connection", (socket) => {
      // Somebody opened the router for this port. The whole internet is not a device at home.
      if (isPublicAddress(socket.remoteAddress ?? "")) socket.destroy();
      else if (socket.remoteAddress !== address) this.#seen = this.#hub.now();
    });
    return new Promise((done) => {
      server.once("listening", () => {
        this.#open.set(address, server);
        done();
      });
      server.on("error", (e: NodeJS.ErrnoException) => {
        this.#problem = e.code === "EADDRINUSE" ? `Another program already uses the port ${app.port} at ${address}.` : `The app could not open ${address}: ${e.message}`;
        done();
      });
    });
  }
}
