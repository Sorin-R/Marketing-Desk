# Connect X

The app shows these steps in **Channels**, next to X. This page has them in one place, with the reasons.

X lets programs post only through an “app” that is registered with X, and it is the only network here that **charges for it**. You buy credits at X in advance. Marketing Desk gets nothing of that money.

The names and prices below are from X's documentation of December 2026. This connection was built from that documentation and tested with a pretend X. It has not been tried with a real account yet.

## What it costs

| | US dollars |
| --- | --- |
| A post | $0.015 |
| A post with a link in the text | $0.20 |
| Changing a post | the same as a new one |
| Deleting a post | $0.01 |
| A picture description for blind people | $0.005 for each picture |
| Reading how a post does | about $0.03 for each post in total, over 90 days |
| Reading the followers | about $0.01 a day |

You can leave the reading out: the app asks you after the sign-in. Before each post, it shows what X will charge. The up-to-date prices are in [X's list](https://docs.x.com/x-api/getting-started/pricing).

A link costs 13 times as much as plain text. Put your address in your profile, and write “link in our profile”.

## Steps

1. Open the [console of X](https://console.x.com), sign in, and read and accept the agreement for developers.
2. Press **New App** or **Create App**, and enter a name, a description and what it is for. You need none of the keys that X may show now.
3. Buy a few credits, and set a **spending limit**.
4. Open the settings of your app for **user authentication** (OAuth 2.0). Choose **Web App** or **Automated App or Bot**, because only these get a secret. If X asks for permissions, choose the one that may read and write.
5. Enter the address that the guide shows as the **callback URL**. On your own computer, it is `http://127.0.0.1:4600/connect/x`.
6. Copy the **Client ID** and the **Client Secret** right away. X shows the secret only once.
7. Enter both in the guide, press **Go on**, and sign in at X.

The app keeps the sign-in fresh by itself.

## What gets posted

| | |
| --- | --- |
| Text | up to 280 characters, or 25,000 with a paid plan at X. The app sees which one you have |
| How X counts | A link counts as 23. Emoji and Chinese, Japanese or Korean characters count as two |
| Pictures | up to 20, JPG, PNG or WebP, 5 MB each |
| Settings | who may answer, polls, paid partnership. See [what each network gets](platforms.md) |
| GIF or video | one, alone in its post. The video is an MP4 of up to 50 MB |

If the answer of X gets lost, the app cannot tell whether the post is online. It then asks you to look, and never sends the post again by itself.

**Changing later.** Only in the first 30 minutes, only posts without pictures, and only if X allows it for your account. X makes a new version of the post, with a new address.

**Numbers.** Views, likes, replies, reposts, quotes and saves of each post. For the account: followers, following and posts.

## When something goes wrong

| The app says | What to do |
| --- | --- |
| Your credits at X are used up | Buy some in the console of X, then send the post again |
| X does not take the same text twice | Change a few words |
| X says that a post with this text is online already | Look on X. An earlier try probably worked |
| X does not accept the two keys of your app | Take the Client ID and the Client Secret, not the API key |
| X no longer accepts the saved sign-in | **Channels, Connect again** |

## Sources

[Prices](https://docs.x.com/x-api/getting-started/pricing), [apps](https://docs.x.com/resources/fundamentals/developer-apps), [signing in](https://docs.x.com/fundamentals/authentication/oauth-2-0/authorization-code), [creating posts](https://docs.x.com/x-api/posts/create-post), [changing posts](https://docs.x.com/x-api/fundamentals/edit-posts), [counting characters](https://docs.x.com/resources/fundamentals/counting-characters)
