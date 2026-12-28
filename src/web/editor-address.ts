/** At which address an editor can open. Editors take a page with https, or one on the computer itself. The address in the Wi-Fi is neither. */
import type { AppState } from "./app.tsx";

const COMPUTER = /^(localhost|127\.0\.0\.1)$/;
/** Whether the address is this app on the computer where it runs. */
export const onComputer = (address: string): boolean => { try { const u = new URL(address); return u.protocol === "http:" && COMPUTER.test(u.hostname) && u.port === location.port; } catch { return false; } };

/** The address that the key must have. null: a server that has no https yet. */
export const editorAddress = (mode: AppState["mode"]): string | null =>
  isSecureContext ? location.origin : mode === "computer" ? `http://localhost${location.port && `:${location.port}`}` : null;

/** Said instead of opening it where it cannot open. null: it can. */
export const whyNotHere = (mode: AppState["mode"]): string | null =>
  isSecureContext ? null
    : mode === "computer" ? `The editor opens only on the computer where Marketing Desk runs. Go to that computer and open ${editorAddress(mode)} there.`
      : "The editor opens only when the address of this app begins with https. The guide for the server says how to get one.";
