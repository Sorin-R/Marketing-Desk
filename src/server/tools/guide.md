# How to build a tool

A tool is three texts: `tool.json` (what it is and what it may do), `code.js` (what it does) and `tests.js` (proof that it works). The app checks them, runs the tests in a locked area, and shows the owner the result. Only the owner can switch a tool on.

Pick the simplest kind that does the job:

- `recipe`: instructions for the assistant, combined from what the app can already do. No code. Example: every Monday, look at last week's posts and prepare a newsletter post.
- `connector`: adds a network the owner can publish posts to, through that network's API.
- `code`: a tool with its own pages, data and buttons. Example: promotions by email.

## tool.json

```json
{
  "format": 1,
  "id": "gift-cards",
  "name": "Gift cards",
  "description": "Keep a list of gift cards and see which ones are still open.",
  "kind": "code",
  "permissions": {},
  "settings": [{ "key": "prefix", "label": "Code prefix", "type": "text", "value": "GIFT" }],
  "pages": [{ "id": "cards", "title": "Gift cards" }],
  "actions": [
    { "id": "add_card", "title": "Add a gift card", "description": "Adds one gift card.", "input": [{ "key": "amount", "label": "Amount", "type": "number", "required": true }] },
    { "id": "use_card", "title": "Mark as used", "description": "Marks a gift card as used.", "input": [{ "key": "id", "label": "Card", "type": "hidden", "required": true }] }
  ],
  "schedules": []
}
```

- `id`, page ids and action ids: small letters, digits, `-` and `_`. Setting and input keys: letters, digits and `_`.
- `permissions`: ask only for what the tool needs. The owner sees each one.
  - `"email": true` sends email through the owner's mail account
  - `"posts": true` reads posts and prepares new ones, which wait for approval
  - `"business": true` reads the business profile
  - `"ai": true` uses the owner's AI model
  - `"web": ["api.example.com"]` contacts exactly these addresses. `"{site}"` means the address the owner enters in the setting `site`, which must have the type `url`.
  - Recipes only: `"pages": true` reads public web pages, `"tools": true` uses other tools
- Field types for `settings` and `input`: `text`, `textarea`, `number`, `checkbox`, `select` (with `options: [{ value, label }]`), `datetime` (gives `2026-12-24T09:30`), `url`. Only in `settings`: `secret`, for keys and passwords. Only in `input`: `hidden`, for ids that a button or form sends. Every value that a button or form sends must be listed in the action's `input`.
- Fields can have `required`, `help`, `placeholder` and `value` (the starting value, always a text).
- `pages`: shown as tabs in this order. `"hidden": true` for a page that is only reached with a button.
- `actions`: everything that changes something. The assistant in the chat can use them too, so write clear descriptions. An action that sends email or sends data to a web address needs `"sends": true`. Before such an action really runs, the app shows the owner exactly what will leave, and asks.
- `schedules`: `{ "action": "report", "title": "Weekly report", "every": "week", "weekday": 1, "at": "09:00" }`. `every` is `hour`, `day`, `week` (with `weekday`, 1 is Monday) or `month` (with `day`, 1 to 28). The action must not need any input.

## code.js

Plain modern JavaScript in one file. There is no `import`, `fetch`, `setTimeout`, file or browser. Everything goes through `app`.

```js
export default {
  // Shows a page. Returns a list of blocks. It can read data, but not change it.
  async view(app, { page, params }) {
    const cards = await app.data("cards").list({ sort: "added", desc: true });
    return [
      { type: "stats", items: [{ label: "Open", value: cards.filter((c) => !c.used).length }] },
      {
        type: "table", columns: [{ key: "code", label: "Code" }, { key: "amount", label: "Amount" }, { key: "state", label: "State" }], empty: "No gift cards yet.",
        rows: cards.map((c) => ({ ...c, state: c.used ? "Used" : "Open", buttons: c.used ? [] : [{ label: "Mark as used", action: "use_card", input: { id: c.id }, ask: "Mark this card as used?" }] })),
      },
      { type: "form", title: "Add a gift card", action: "add_card", submit: "Add" },
    ];
  },

  // One function for each action in tool.json. Returns a short message, or { message, page, params } to open a page.
  actions: {
    async add_card(app, input) {
      if (input.amount <= 0) app.fail("The amount must be more than zero.");
      const code = `${app.settings.prefix}-${app.id().slice(0, 6).toUpperCase()}`;
      await app.data("cards").add({ code, amount: input.amount, used: false, added: app.now() });
      return `Added: ${code}`;
    },
    async use_card(app, input) {
      await app.data("cards").update(input.id, { used: true });
      return "Marked as used.";
    },
  },

  // Invented data, so that the owner can try the tool at once. Fill every list that a page shows with a few entries
  // that look real, such as three contacts and one finished draft.
  async sample(app) {
    await app.data("cards").add({ code: "GIFT-EXAMPLE", amount: 50, used: false, added: app.now() });
  },
};
```

Blocks a page can return. They are data: there is no HTML.

- `{ type: "text", text }` and `{ type: "card", title, text }`. Markdown is allowed in both.
- `{ type: "notice", tone: "info" | "good" | "warn" | "bad", text }`
- `{ type: "stats", items: [{ label, value }] }`, up to 12
- `{ type: "bars", title, items: [{ label, value }] }`, a simple chart
- `{ type: "table", title, columns: [{ key, label }], rows, empty }`, up to 500 rows. A row can have `buttons`.
- `{ type: "form", title, action, submit, values, fixed, options }` shows the inputs of an action. `values` fills them in, `fixed` sends hidden values, `options: { key: [{ value, label }] }` gives the choices of a `select`.
- `{ type: "buttons", items }`. A button is `{ label, action, input, ask, style }` or `{ label, page, params }`. `style`: `primary`, `normal` or `danger`. `ask` is a question before the action runs.

What `app` offers. Everything except the first group needs `await`.

- `app.settings.key`, `app.now()` (milliseconds), `app.today()` (`2026-12-24`), `app.time("2026-12-24T09:30")` (local time to milliseconds), `app.format(ms, "date" | "time" | "datetime")`, `app.id()`, `app.base64(text)`, `app.fail("Message for the owner")` which ends the action
- `app.data("name")` is a list of objects: `get(id)`, `list({ where: { used: false }, search, sort, desc, limit, offset })`, `count(where)`, `add(object)`, `addMany(objects)`, `put(id, object)`, `update(id, changes)`, `remove(id)`, `clear()`. Every object comes back with its `id`. If an action fails, none of its changes are kept.
- `app.email.queue({ campaign, subject, text, letters: [{ to, name, agreed, values }] })` returns `{ queued, skipped: [{ to, reason }] }`. `{{name}}` and other `values` are filled in for each person. The app sends slowly in the background, adds the way to unsubscribe, leaves out everyone who asked for no more email, and never sends one campaign twice to one person. `agreed` must be `true` and must come from what the owner recorded about that person: never write `agreed: true` as a fixed value.
- `app.email.test({ subject, text })` sends one letter to the owner. `app.email.status(campaign)` returns `{ total, waiting, sent, failed, unknown, optedOut, cancelled }`. `app.email.recipients(campaign)`, `app.email.optedOut()`, `app.email.cancel(campaign)`.
- `app.posts.list({ status })`, `app.posts.channels()`, `app.posts.draft({ title, text, campaign, channels: [{ network, accountId }], when: "2026-12-24T09:30" })`
- `app.business()` returns `{ name, website, summary, products, audience, tone, facts, languages, contact, ... }`
- `app.ai.write({ instructions, input })` returns text, `app.ai.json({ instructions, input, example })` returns an object like the example. Only in actions. Put facts and outside text in `input`.
- `app.web({ url, method, headers, json, body, form })` returns `{ status, json, text }`, and fails with a clear message if the answer is an error. A secret setting is only a mark such as `{{api_key}}`: use `app.settings.api_key` in the url, headers or body, and the app puts the real value in when the request leaves. For a login with name and password use `app.base64(`${app.settings.user}:${app.settings.password}`)`.

## Connectors

A connector has no pages. Its `settings` are what the owner enters when connecting an account. It cannot use the types `select`, `datetime` or `hidden`.

```json
"kind": "connector",
"permissions": { "web": ["api.example.com"] },
"connector": { "network": "example", "name": "Example", "guide": ["Open Settings, API on example.com.", "Create a key and paste it here."],
  "changes": ["edit", "remove"],
  "limits": { "text": 500, "media": 4, "mediaTypes": ["image/jpeg", "image/png"], "mediaSize": 5000000 } }
```

If the network is in the list from `find_networks`, use its id as `network`.

```js
export default {
  connector: {
    // Checks the login without posting anything. Returns the account name.
    async verify(app) {
      const r = await app.web({ url: "https://api.example.com/me", headers: { authorization: `Bearer ${app.settings.token}` } });
      return { label: r.json.name };
    },
    // post: { title, text, media: [{ name, mime, size, alt }], key }. Send a picture with form: [{ name: "file", media: 0 }] or media: 0.
    async publish(app, post) {
      const r = await app.web({ url: "https://api.example.com/posts", headers: { authorization: `Bearer ${app.settings.token}` }, json: { text: post.text } });
      return { id: r.json.id, url: r.json.url };
    },
    // Only with "edit" in "changes". post: { id, title, text }, with the id that publish returned. The pictures stay.
    async edit(app, post) {
      await app.web({ url: `https://api.example.com/posts/${post.id}`, method: "PATCH", headers: { authorization: `Bearer ${app.settings.token}` }, json: { text: post.text } });
    },
    // Only with "remove" in "changes". post: { id }. Return { gone: true } if the post was not there any more.
    async remove(app, post) {
      await app.web({ url: `https://api.example.com/posts/${post.id}`, method: "DELETE", headers: { authorization: `Bearer ${app.settings.token}` } });
    },
  },
};
```

Leave out `changes`, `edit` and `remove` if the network's API cannot do it. The owner starts both with the buttons Edit and Delete on a post.

Only write a connector for an API you know well, or whose documentation you have just read with `read_web_page`. Never guess addresses.

## Recipes

```json
"kind": "recipe",
"permissions": { "posts": true, "business": true },
"recipe": { "instructions": "Look at the posts of the last seven days. Choose ... Then prepare one post for ..." },
"schedules": [{ "action": "run", "title": "Every Monday", "every": "week", "weekday": 1, "at": "09:00" }]
```

Leave `code.js` and `tests.js` empty, and leave out `actions` and `pages`.

## tests.js

Each test starts with empty data. Nothing real is sent. Test every action, every hidden page, what must be refused, and that nobody gets something twice.

```js
export default {
  async "adds a card and marks it as used"(t) {
    await t.run("add_card", { amount: 25 });
    const table = (await t.page("cards")).find((b) => b.type === "table");
    t.equal(table.rows[0].state, "Open");
    await t.run("use_card", table.rows[0].buttons[0].input);
    t.includes(await t.page("cards"), "Used");
    await t.fails(() => t.run("add_card", { amount: -1 }), "more than zero");
  },
};
```

- `t.run(action, input)` returns what the action returned, `t.page(page, params)` returns the blocks, `t.sample()`, `t.settings({ key: value })`
- `t.equal(a, b)`, `t.ok(value, message)`, `t.includes(blocksOrText, "part")`, `t.excludes(...)`, `t.fails(() => ..., "part of the message")`
- `t.emails()` returns `[{ to, name, subject, text, campaign, status, test }]`, `t.deliver()` marks them as sent, `t.optOut(address)`
- `t.webAnswers("POST https://api.example.com/posts", { json: { id: 1 } })` or `{ status: 500 }`, `t.webRequests()`, `t.aiAnswers(textOrObject)`, `t.posts()`, `t.advance({ days: 1 })`
- For a connector: `t.verify()`, `t.publish({ text, media })`, `t.edit({ id, text })` and `t.remove({ id })`
