import type { ConnectorInfo } from "../../shared/types.ts";
import type { Ctx } from "../context.ts";
import { bluesky } from "./bluesky.ts";
import { discord } from "./discord.ts";
import { email } from "./email.ts";
import { facebook } from "./facebook.ts";
import { googleBusiness } from "./google-business.ts";
import { instagram } from "./instagram.ts";
import { linkedin, linkedinPage } from "./linkedin.ts";
import { mastodon, pixelfed } from "./mastodon.ts";
import { pinterest } from "./pinterest.ts";
import { slackConnector } from "./slack.ts";
import { telegram } from "./telegram.ts";
import { threads } from "./threads.ts";
import { tiktok } from "./tiktok.ts";
import type { Connector } from "./types.ts";
import { wordpress } from "./wordpress.ts";
import { x } from "./x.ts";
import { youtube } from "./youtube.ts";
import { backTo } from "../signin.ts";

export const CONNECTORS: Connector[] = [facebook, instagram, threads, linkedin, linkedinPage, googleBusiness, pinterest, youtube, tiktok, x, telegram, discord, slackConnector, bluesky, mastodon, pixelfed, wordpress, email];

const byNetwork = new Map(CONNECTORS.map((c) => [c.network, c]));
/** The built-in ones first: a tool cannot take the place of one of them. */
export const connector = (ctx: Ctx, network: string): Connector | undefined => byNetwork.get(network) ?? ctx.tools?.connector(network);

export const isBuiltIn = (network: string): boolean => byNetwork.has(network);

export const connectorInfo = (ctx: Ctx): ConnectorInfo[] =>
  [...CONNECTORS, ...(ctx.tools?.connectors() ?? [])].map(({ network, name, description, fields, guide, limits, wizard, signIn }) => ({ network, name, description, fields, guide, limits, wizard, ...(signIn && { back: backTo(ctx.env, { network, signIn }) }) }));
