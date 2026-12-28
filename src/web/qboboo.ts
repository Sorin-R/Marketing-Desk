/** The hosted script of the Qboboo editor, which its documentation asks for. It is loaded only when somebody opens the editor. */
import type { Handle, OpenOptions } from "./editor-kinds.ts";

interface Sdk { init(options: OpenOptions): Promise<Handle> }

let loading: Promise<Sdk> | undefined;
const load = (from: string): Promise<Sdk> => (loading ??= new Promise<Sdk>((done, fail) => {
  const script = document.createElement("script");
  const broken = () => { loading = undefined; script.remove(); fail(new Error("The editor could not be loaded. Check your internet connection. A program that blocks ads can also be the reason.")); };
  script.src = `${from}/sdk/qboboo.js`;
  script.onerror = broken;
  script.onload = () => { const sdk = (window as { Qboboo?: Sdk }).Qboboo; if (sdk) done(sdk); else broken(); };
  document.head.append(script);
}));

export const openQboboo = async (options: OpenOptions): Promise<Handle> => {
  const sdk = await load(options.editorOrigin);
  return sdk.init(options).catch((e: Error) => { throw /did not respond/i.test(e.message) ? new Error(`The editor did not start. Most often, the reason is the address of your key: in the dashboard of Qboboo, under API keys, its website must be exactly ${location.origin}.`) : e; });
};
