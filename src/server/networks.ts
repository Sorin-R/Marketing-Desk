import { network, NETWORKS, type Network } from "../shared/networks.ts";
import type { Ctx } from "./context.ts";

/** The built-in list, and the networks that tools add. */
export const allNetworks = (ctx: Ctx): Network[] => [...NETWORKS, ...(ctx.tools?.networks() ?? [])];
export const findNetwork = (ctx: Ctx, id: string): Network | undefined => network(id) ?? ctx.tools?.networks().find((n) => n.id === id);
