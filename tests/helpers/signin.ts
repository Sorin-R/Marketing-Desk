import { createHash } from "node:crypto";
import { accountCredentials, connectorCtx, getAccount, listAccounts } from "../../src/server/accounts.ts";
import { connector } from "../../src/server/connectors/index.ts";
import type { ConnectorCtx, MediaFile, Outgoing } from "../../src/server/connectors/types.ts";
import type { Options } from "../../src/shared/options.ts";
import { addMedia } from "../../src/server/media.ts";
import { approvePost, createPost, getPost } from "../../src/server/posts.ts";
import { Publisher } from "../../src/server/publisher.ts";
import { SignIns } from "../../src/server/signin.ts";
import { testApp } from "./app.ts";
import { APP, fakeNetworks, type Name } from "./fake-signin.ts";

export const DAY = 86_400_000;
export const HOUR = 3_600_000;
export const ANSWERS: Record<Name, Record<string, unknown>> = {
  pinterest: { board: "111" }, youtube: { privacy: "public", kids: "no", category: "22" }, tiktok: { how: "inbox" }, x: { numbers: "yes" },
};
export const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from("ftypmp42\0\0\0\0mp42isom"), Buffer.alloc(6_000, 7)]);

/** An app whose four networks are pretend ones, and a user who signs in there. */
export function world(env: Record<string, string> = {}) {
  const net = fakeNetworks();
  const ctx = testApp({ env, fetch: ((...a: Parameters<typeof fetch>) => net.fetch(...a)) as typeof fetch });
  net.now = () => ctx.clock.now;
  const signIns = new SignIns(ctx);
  /** Goes to the network's page and back. */
  const visit = async (network: Name, o: Parameters<typeof net.allow>[1] = {}, app: Record<string, unknown> = { ...APP }) => {
    const { ticket, address } = signIns.start(network, app);
    const back = net.allow(address, o);
    await signIns.returned(network, new URL(back).searchParams);
    return { ticket, address, back, view: signIns.look(ticket) };
  };
  const connect = async (network: Name, answers: Record<string, unknown> = {}, o: Parameters<typeof net.allow>[1] = {}) => {
    const { ticket, view } = await visit(network, o);
    if (view.stage !== "asking") throw new Error(view.error ?? view.stage);
    return (await signIns.answer(ticket, { ...ANSWERS[network], ...answers })).account!;
  };
  const film = () => addMedia(ctx, "soup.mp4", MP4).then((m) => m.id);
  const send = async (network: Name, text: string, o: { title?: string; mediaIds?: number[]; options?: Options } = {}) => {
    const p = createPost(ctx, { title: o.title ?? "", campaign: "", text, mediaIds: o.mediaIds ?? [], targets: [{ network, accountId: listAccounts(ctx).find((a) => a.network === network)!.id, options: o.options }], scheduledLocal: null }, "user", true);
    approvePost(ctx, p.id);
    await new Publisher(ctx).tick();
    return getPost(ctx, p.id);
  };
  /** The connector alone, with an account that works. */
  const direct = async (network: Name, answers: Record<string, unknown> = {}, o: Parameters<typeof net.allow>[1] = {}) => {
    const a = await connect(network, answers, o);
    const c = connector(ctx, network)!;
    const waits: number[] = [];
    const state: Record<string, unknown> = {};
    const cx = (extra: Partial<ConnectorCtx> = {}) => connectorCtx(ctx, c, accountCredentials(ctx, a.id), { idempotencyKey: "md-1-1", state, sleep: async (ms) => void waits.push(ms), ...extra });
    return { ...both, c, cx, waits, state, account: () => getAccount(ctx, a.id)!, publish: (text: string, media: MediaFile[] = [], title = "", extra: Partial<ConnectorCtx> = {}, more: Partial<Outgoing> = {}) => c.publish(cx(extra), { title, text, media, ...more }) };
  };
  const both = { ctx, net, signIns, visit, connect, send, film };
  return { ...both, direct };
}

export const file = (more: Partial<MediaFile> = {}, bytes = Buffer.from("picture")): MediaFile => ({ name: "soup.png", mime: "image/png", size: bytes.length, alt: "A bowl of soup", mark: createHash("sha256").update(bytes).digest("hex"), read: async () => bytes, ...more });
export const clip = (size = 6_000, more: Partial<MediaFile> = {}): MediaFile => file({ name: "soup.mp4", mime: "video/mp4", alt: "", ...more }, Buffer.alloc(size, 7));
