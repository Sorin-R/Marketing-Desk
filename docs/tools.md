# Tools

A tool is one small package: a description of what it is and may do, its code, and its tests. The assistant writes all three when someone asks for a tool in the chat. People can write one too.

[The guide for the assistant](../src/server/tools/guide.md) describes the format and everything a tool can call. It is also the reference for people. [Email promotions](../src/server/tools/examples/email-promotions/) is a complete example.

## Three kinds

| Kind | What it is | Contains code |
| --- | --- | --- |
| Recipe | Instructions for the assistant, by hand or at planned times | No |
| Connector | A new network to publish to, described by its web requests. It can also change and delete posts there, if the network allows it | Yes |
| Code tool | Pages, buttons and its own data | Yes |

## Share a tool

- **Manage → Save as a file** writes `NAME.tool.json`. It contains the tool, but no data, settings or passwords.
- **Tools → Add a tool from a file** reads such a file. The app runs all checks again, and the new owner tries the tool and decides whether to keep it.

## What keeps the owner safe

Assume that every tool could be written by someone with bad intentions, because the AI may have been misled.

1. **A separate engine.** The code runs in QuickJS, a small JavaScript engine compiled to WebAssembly. It has no internet, files, timers or access to the computer.
2. **A locked process.** That engine runs in its own Node.js process, started with `--permission` and an empty environment. It can read only the engine itself. It has limits for memory and time, and ends after the job.
3. **One door.** The tool can only send requests to `src/server/tools/host.ts`. Every rule is checked there, in the same way for tests, trials and real use. Add new abilities there and nowhere else.
4. **Tests that watch.** The checks run every page and action with invented data. If the code tries something outside its access, it is blocked and cannot be kept.
5. **The owner confirms what leaves.** The app first runs the action without sending and shows the result. After “yes” it runs again under the same conditions, and stops if the result is different.
6. **Data, not web pages.** A tool returns blocks such as tables and forms, and the app draws them. It cannot put its own HTML or scripts on the screen.
7. **The assistant has no switch.** It can build and prepare. It cannot keep a tool, confirm sending, or widen access.

`tests/tools-safety.test.ts` guards these points. If you change the sandbox or the host, add a test that tries to break your change.

## Check a tool while you write it

```sh
node tests/helpers/fake-services.ts   # pretend AI and mail server
npm run dev
```

Add your file on the Tools page. The report names each check and what went wrong.
