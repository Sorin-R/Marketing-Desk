/** What the app asks for at each network, as the networks write it. The guides show the same words. */
export const PINTEREST_SCOPES = ["boards:read", "boards:write", "pins:read", "pins:write", "user_accounts:read"];
/** The second one is only for subtitles. */
export const YOUTUBE_CAPTIONS = "https://www.googleapis.com/auth/youtube.force-ssl";
export const YOUTUBE_SCOPE = `https://www.googleapis.com/auth/youtube ${YOUTUBE_CAPTIONS}`;
export const BUSINESS_SCOPE = "https://www.googleapis.com/auth/business.manage";
export const TIKTOK_SCOPES = ["user.info.basic", "user.info.stats", "video.list", "video.publish", "video.upload"];
export const X_SCOPES = ["tweet.read", "tweet.write", "users.read", "media", "offline.access"];

/** Dollars that X charges, from its price list of December 2026. */
export const X_PRICE = { post: 0.015, postWithLink: 0.2, remove: 0.01, look: 0.001, account: 0.01, altText: 0.005 };
/** X allows changes for this long. */
export const X_EDIT_MINUTES = 30;
