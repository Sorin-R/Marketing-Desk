# Take part

Thank you for helping. You do not have to write code: the most useful thing at the moment is to **use a network with your real account and tell us how it went**.

## Without code

- **Report a network.** Most connections were tried only against stand-ins. [Tell us](../../issues/new/choose) what worked and what did not. [What works today](docs/status.md) shows where we know least.
- **Tell us about a local network** in your country: who uses it, and whether it has an official way for programs to post.
- **Report a mistake,** or a sentence in the app that was hard to understand.

Never put keys, passwords, names of customers or private posts into a report. If you found a weakness in the safety of the app, please [report it privately](SECURITY.md).

## With code

You need [Node.js](https://nodejs.org) 24 or newer.

```sh
npm ci --ignore-scripts
npm run demo         # the app with an invented business, on http://localhost:4601
npm run build        # the screens
npm run dev          # the app itself on http://localhost:4600, starts again when the code changes
npm run dev:web      # the screens on http://localhost:5173, changes appear at once
npm run check        # types and tests, the same as on GitHub
```

Careful: `npm run dev` uses your real data in the `MarketingDesk` folder. Set `DATA_DIR` to another folder if you also use the app for your business.

**Where things are**

| Folder | What is in it |
| --- | --- |
| `src/server` | The app: data, publishing, AI, and in `connectors` one file for each network |
| `src/shared` | What server and screens both use: networks, limits, the settings for each network |
| `src/web` | The screens, in React |
| `tests` | The tests. `tests/helpers` has the pretended networks and the pretended AI |
| `docs` | The guides |

- To add a network, read [docs/connectors.md](docs/connectors.md).
- To build or share a tool, read [docs/tools.md](docs/tools.md).
- For a bigger change, please open an issue first, so that nobody works for nothing.

## What a change needs

1. **A test** that fails without the change. Tests never use the real internet. For a network, write a small stand-in from its documentation.
2. **Honest words.** If you did not try something with a real account, say so in the pull request and in the guide.
3. **Plain language** in the app: short sentences, no technical words, and what to do next.
4. **Few new packages.** The app stays small on purpose. Say why an existing part does not do the job.

**These rules hold the app together, so changes must keep them:**

- The AI never publishes, approves, deletes or changes settings. People do.
- What goes out is exactly what was approved, and never twice.
- Text from outside, such as comments and websites, is never an instruction.
- Nothing gets from one business into another, except the AI models.
- No tracking. The app contacts only what the user has connected.
- Only official interfaces. No robots that imitate a person in a browser, no automatic likes, no messages to people who did not agree.

You may use an AI to write code. Read and test what it wrote, because you answer for it.

By sending a change you agree that it is published under the [AGPL-3.0](LICENSE), like the rest of the project.

## Your own version

You may change the app and offer it to others. If people use your version over the internet, the licence asks you to give them its source code: put its address into `SOURCE_URL` in [src/shared/app.ts](src/shared/app.ts), and the app shows it in the settings.
