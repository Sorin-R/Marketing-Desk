# Add a network

A connector is one TypeScript file in `src/server/connectors/`. It says what the user has to enter, what the network allows, and how to post. The screens, encryption, scheduling, retries and approval work without extra code.

This page is for connectors that ship with the app. For your own use, ask in the chat instead, for example “Add a tool to publish to example.com”. The assistant then builds a connector tool, which runs in the locked area described in [tools.md](tools.md) and can be shared as a file.

## 1. Write the file

```ts
import type { Connector } from "./types.ts";

export const example: Connector = {
  network: "example",               // the id used in src/shared/networks.ts
  name: "Example",
  description: "Posts to your Example page.",
  fields: [
    { key: "token", label: "Access token", type: "secret", required: true },
  ],
  guide: ["Open Settings, then Developers.", "Create a token and paste it here."],
  limits: { text: 1000, media: 4, mediaTypes: ["image/jpeg", "image/png"], mediaSize: 5_000_000 },
  hosts: () => ["api.example.com"],

  async verify(ctx) {
    const me = await ctx.http("https://api.example.com/me", { headers: { authorization: `Bearer ${ctx.creds.token}` } });
    return { label: me.json<{ name: string }>().name };
  },

  async publish(ctx, post) {
    const sent = await ctx.http("https://api.example.com/posts", {
      headers: { authorization: `Bearer ${ctx.creds.token}` },
      json: { text: post.text },
      commit: true,
    });
    const { id, url } = sent.json<{ id: string; url: string }>();
    return { id, url };
  },
};
```

Some networks need more:

- `identity` lists the fields that together stand for the account, for example `["page"]`, or `["label"]` if the name that `verify` returns is unique. When the user connects the same one again, its login details are renewed and planned posts keep working. After a disconnect, the same account gets its earlier posts back.
- `wizard` opens a longer guide instead of the form. Facebook, Instagram, Threads and LinkedIn use it, see `src/web/pages/MetaDialog.tsx`, `ThreadsDialog.tsx` and `LinkedInDialog.tsx`. For a network with `signIn`, set it to `"signin"` and write the steps in `GUIDES` in `SignInDialog.tsx`.
- `login` turns what the user typed into what the app keeps, for example a key for an hour into a lasting one. What it does not return is forgotten.
- `renew` gets a new key before the saved one runs out. The app asks every hour, and the connector answers `null` while the key is still fresh. Keep the end date as `until` in the login details, so that the app can warn the user two weeks before. A connector with `until` and without `renew` is for networks whose keys only the user can replace: the app then asks for a new one in time.
- A field can be a choice: `type: "select"` with `options`. With `when: ["how", "direct"]`, it is asked only when the field `how` has that answer.
- `verify` can return `limits` that belong to this account, for example a longer text for paying members. `limits.approve` is a sentence that the user reads before approving a post.
- `publish` can return `waits` when the network keeps the post for the owner, who has to finish it there. It says how, and the app shows it with a button to copy the text.
- `verify` can return a `note` that says what the key does not allow. It is shown under the channel.
- If the network takes pictures only from a web address, set `viaPage: true` and call `ctx.webAddress(file)`. The picture then goes over the user's Facebook Page, where nobody sees it. Without a connected Page, the app allows only text.
- If a network refuses some picture types, sizes or proportions, add it to `FITS` in `src/shared/pictures.ts`. The app then picks a version that fits, and offers to make one.

### Settings of a post

Covers, tags, polls and the like are a list for each network in `src/shared/options.ts`. The screens, the check, the chat and the AI all read this list, so a new setting needs one entry there and one line in the connector.

```ts
example: [
  { key: "tags", label: "Tags", type: "list", max: 50, most: 10, ai: "3 to 6 topics, separated by commas" },
  { key: "quiet", label: "Send it without a sound", type: "check", usual: true },
],
```

- `publish` gets the settings in `post.options`. A cover, a PDF and the upright version for a story come as files beside it.
- `usual: true` puts the setting into **Usual settings** on the page Channels.
- `ai` tells the AI what to write there. Never give it to a setting that decides who can see a post, who paid for it or who is tagged.
- `when` shows a setting only where it makes sense, for example only for videos. `rare: true` moves it under **More settings**.
- What the network would refuse belongs into `lookAt` in the same file. The user then reads it before the approval, not after it.
- `choices` in the connector reads lists such as boards or playlists. `cannot` says why a setting does not work with the present key.

### Signing in on the network's page

Many networks send the user to a page of their own and give out a key that lasts only an hour or so (OAuth 2). Add `signIn` for them, and use `keyPlace` from `oauth.ts` for the requests. `pinterest.ts` is a short example.

- `fields` holds only the two keys of the user's app, `id` and `secret`.
- `page` makes the address of the sign-in page. Always send `state` along, and the `verifier` as a challenge if the network takes one.
- `keys` turns the code that comes back into the keys to keep. `keyPlace` sets `token`, `refresh`, `since`, `ends` and `until`.
- `ask` says who signed in and what the user still has to choose, for example a board. `settle` checks the answers.
- `renew` gets the next key. With `ends` in the login details, the app calls it right before it needs a key, and never twice at the same time.
- `local: true` means that the network sends people back only to their own computer. If the app runs on a server, the user copies the address of the last page into the app. `host` is for networks that take `localhost` but not `127.0.0.1`.

The tests for this are in `tests/signin.test.ts`.

### Reading metrics

If the network says how a post did, add `numbers`. The app then asks for the posts of the last 90 days and shows the answers on the Metrics page. Without it, the user can type the numbers in.

```ts
  async numbers(ctx, [id]) {
    const reply = await ctx.http(`https://api.example.com/posts/${id}`, { headers: { authorization: `Bearer ${ctx.creds.token}` }, accept: [404] });
    if (reply.status === 404) return [{ numbers: {}, gone: true }];
    const p = reply.json<{ views: number; likes: number }>();
    return [{ numbers: { views: p.views, likes: p.likes } }];
  },
```

- It gets the ids that `publish` returned and gives one answer for each, in the same order. `numbersAtOnce` says how many fit into one question.
- **Leave out a number that the network does not share.** A missing number is shown as unknown, a 0 as 0.
- If a post gets its final id only later, return it as `id`, with its `url`. The app keeps it.
- `note` tells the user why something is missing and what they can do about it, for example which permission the key needs.
- All possible names are in `METRICS` in `src/shared/results.ts`. Reactions and kinds of clicks are parts of a number: `reactionNumbers` in `src/server/connectors/types.ts` makes them.

If the network lets the app read the public posts of others, add `look`. It gets the name of an account and returns its followers and newest posts for the page Competitors. `src/server/connectors/bluesky.ts` is a short example.

If the network lets the app search the posts of everybody, add `search`. It gets all words at once, so that one sign-in is enough, and returns the public posts for each of them for the part Mentions of the page Competitors. `src/server/connectors/mastodon.ts` is a short example.

`measures` lists what the network can tell about a post, so the Metrics page also shows the numbers that are still unknown. `words` gives a number the name that people know from this network, and `silent` says in one or two sentences what the network keeps to itself.

If the network also tells something about the whole channel, add `account`. The app asks every six hours and keeps one line for each day, so it can show the growth. `now` has the numbers of this moment, `recent` those that the network counted for the last 28 days.

```ts
  measures: { post: ["views", "likes"], words: { followers: "Subscribers" }, silent: "Example does not tell who saw a post." },

  async account(ctx) {
    const me = (await ctx.http("https://api.example.com/me", { headers: { authorization: `Bearer ${ctx.creds.token}` } })).json<{ followers: number }>();
    return { now: { followers: me.followers } };
  },
```

### Changing and deleting

If the network allows it, add `edit` and `remove`. The post then gets the buttons **Edit** and **Delete** for this channel. Without them, the app opens the post and the user does it by hand.

```ts
  async edit(ctx, post, next) {
    const reply = await ctx.http(`https://api.example.com/posts/${post.id}`, { method: "PATCH", headers: { authorization: `Bearer ${ctx.creds.token}` }, json: { text: next.text }, accept: [404] });
    return reply.status === 404 ? "gone" : "done";
  },

  async remove(ctx, post) {
    const reply = await ctx.http(`https://api.example.com/posts/${post.id}`, { method: "DELETE", headers: { authorization: `Bearer ${ctx.creds.token}` }, accept: [404] });
    return reply.status === 404 ? "gone" : "done";
  },
```

- `post` has the id that `publish` returned, the current title and text, the number of pictures and the time. `ctx.state` still holds what `publish` kept there, for example the ids of an album.
- **Return `"gone"` only when the network says that this post does not exist.** The app then stops offering it. A missing permission is a `PublishError` that says what to add.
- If a changed post gets a new id, return `{ id, url }` instead of `"done"`.
- **Pictures have to stay.** Some networks remove them when an edit does not send them again.
- `ways` tells the user in advance about a time limit, or that something has to be done by hand or is not possible.

## 2. Add it to the list

Import it in `src/server/connectors/index.ts` and put it in `CONNECTORS`. If the network is new, add a line to `src/shared/networks.ts` and to `NETWORKS.md`. A test compares the two. The type of the network decides what it takes (posts, messages, products and ads) and what it is best for. Write `uses` or `best` on its line only when the network differs from its type. A new country also goes into `AREAS` in `src/shared/find-networks.ts`.

## Rules

- **Use `ctx.http` for every request.** It reaches only the addresses in `hosts`, follows no redirects, and hides secrets in error messages.
- **`verify` must not post anything.** It checks the login and returns the account name.
- **Mark the request that makes the post public with `commit: true`.** If the connection breaks during that request, the app asks the user to check instead of posting twice. Upload large files before it, in requests of their own, because those can be repeated safely.
- **Add `repeatable: true` only if the network really ignores a repeated request.** Mastodon does, through its `Idempotency-Key` header and `ctx.idempotencyKey`.
- **Throw `PublishError` for problems you recognise.** Use `"retry"` when nothing was posted and waiting may help, `"fatal"` when nothing was posted and waiting will not help, and `"unknown"` when nobody can tell. Write the message for a person who runs a shop, not for a programmer.
- **Follow the network's rules.** No browser robots, no private interfaces, no tricks around limits. They get users banned.

## Test it

Copy a test from `tests/connectors.test.ts`. The tests answer requests themselves, so they need no account. Before you share a connector, also try it once with a real account and say so in the pull request.
