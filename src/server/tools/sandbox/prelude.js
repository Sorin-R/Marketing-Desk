// Runs inside the engine, before the tool. It builds the "app" object that is the tool's only way to do anything.
// It is a convenience, not a guard: every call is checked again outside, where the tool cannot reach.
(() => {
  const send = globalThis.__call;
  const now = globalThis.__sync;
  delete globalThis.__call;
  delete globalThis.__sync;
  const call = (method, ...args) => send(method, JSON.stringify(args)).then((r) => (r === "" ? undefined : JSON.parse(r)));
  const sync = (method, ...args) => JSON.parse(now(method, JSON.stringify(args)));

  class Stop extends Error {}
  const fail = (message) => {
    throw new Stop(String(message));
  };

  const makeApp = (settings) =>
    Object.freeze({
      settings: Object.freeze({ ...settings }),
      timezone: sync("timezone"),
      now: () => sync("now"),
      today: () => sync("today"),
      format: (ms, style = "datetime") => sync("format", ms, style),
      time: (local) => sync("time", local),
      id: () => sync("id"),
      base64: (text) => sync("base64", String(text)),
      fail,
      data: (name) => ({
        get: (id) => call("data.get", name, id),
        list: (options = {}) => call("data.list", name, options),
        count: (where = {}) => call("data.count", name, where),
        add: (value) => call("data.add", name, value),
        addMany: (values) => call("data.addMany", name, values),
        put: (id, value) => call("data.put", name, id, value),
        update: (id, change) => call("data.update", name, id, change),
        remove: (id) => call("data.remove", name, id),
        clear: () => call("data.clear", name),
      }),
      email: Object.freeze({
        queue: (mailing) => call("email.queue", mailing),
        test: (letter) => call("email.test", letter),
        status: (campaign) => call("email.status", campaign),
        recipients: (campaign) => call("email.recipients", campaign),
        optedOut: () => call("email.optedOut"),
        cancel: (campaign) => call("email.cancel", campaign),
      }),
      posts: Object.freeze({ list: (options = {}) => call("posts.list", options), draft: (post) => call("posts.draft", post), channels: () => call("posts.channels") }),
      business: () => call("business"),
      ai: Object.freeze({ write: (request) => call("ai.write", request), json: (request) => call("ai.json", request) }),
      web: (request) => call("web", request),
    });

  const text = (v) => (typeof v === "string" ? v : JSON.stringify(v));
  const makeTest = (tool, first) => {
    let app = makeApp(first);
    const act = async (id, input) => {
      if (typeof tool.actions?.[id] !== "function") throw new Error(`code.js has no action "${id}".`);
      const clean = await call("test.begin", id, input ?? {});
      try {
        const r = await tool.actions[id](app, clean);
        return typeof r === "string" ? { message: r } : (r ?? { message: "" });
      } finally {
        await call("test.end");
      }
    };
    return {
      run: act,
      page: async (page, params = {}) => call("test.blocks", page, await tool.view(app, { page, params })),
      verify: async () => tool.connector.verify(app),
      publish: async (post) => tool.connector.publish(app, { title: "", text: "", media: [], ...post }),
      edit: async (post) => tool.connector.edit(app, { id: "1", title: "", text: "", ...post }),
      remove: async (post) => tool.connector.remove(app, { id: "1", ...post }),
      sample: async () => {
        await call("test.setup");
        await tool.sample?.(app);
        await call("test.end");
      },
      settings: async (values) => void (app = makeApp(await call("test.settings", values))),
      emails: () => call("test.emails"),
      posts: () => call("test.posts"),
      optOut: (address) => call("test.optOut", address),
      deliver: () => call("test.deliver"),
      webAnswers: (address, answer) => call("test.webAnswers", address, answer),
      webRequests: () => call("test.webRequests"),
      aiAnswers: (answer) => call("test.aiAnswers", answer),
      advance: async ({ days = 0, hours = 0, minutes = 0 }) => {
        const ms = ((days * 24 + hours) * 60 + minutes) * 60000;
        sync("advance", ms);
        await call("test.advance", ms);
      },
      ok: (value, message = "Expected a true value") => {
        if (!value) throw new Error(message);
      },
      equal: (a, b) => {
        if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`Expected ${JSON.stringify(b)} but got ${JSON.stringify(a)}`.slice(0, 1500));
      },
      includes: (where, part) => {
        if (!text(where).includes(part)) throw new Error(`Expected to find "${part}" in: ${text(where)}`.slice(0, 1500));
      },
      excludes: (where, part) => {
        if (text(where).includes(part)) throw new Error(`Did not expect to find "${part}".`);
      },
      fails: async (work, part = "") => {
        let message;
        try {
          await work();
        } catch (e) {
          message = String(e?.message ?? e);
        }
        if (message === undefined) throw new Error("Expected an error, but it worked.");
        if (!message.toLowerCase().includes(part.toLowerCase())) throw new Error(`Expected an error with "${part}" but got: ${message}`);
      },
    };
  };

  const explain = (e) => ({ ok: false, kind: e instanceof Stop ? "stop" : e?.name === "AppError" ? "app" : "bug", message: String(e?.message ?? e).slice(0, 2000), stack: String(e?.stack ?? "").slice(0, 2000) });
  const jobs = {
    load: (tool, job, tests) => ({ view: typeof tool?.view === "function", sample: typeof tool?.sample === "function", actions: Object.keys(tool?.actions ?? {}), connector: { verify: typeof tool?.connector?.verify === "function", publish: typeof tool?.connector?.publish === "function", edit: typeof tool?.connector?.edit === "function", remove: typeof tool?.connector?.remove === "function" }, tests: Object.keys(tests ?? {}) }),
    view: (tool, job) => tool.view(makeApp(job.settings), { page: job.page, params: job.params ?? {} }),
    action: (tool, job) => {
      if (typeof tool.actions?.[job.action] !== "function") throw new Error(`code.js has no action "${job.action}".`);
      return tool.actions[job.action](makeApp(job.settings), job.input);
    },
    sample: async (tool, job) => void (await tool.sample?.(makeApp(job.settings))),
    verify: (tool, job) => tool.connector.verify(makeApp(job.settings)),
    publish: (tool, job) => tool.connector.publish(makeApp(job.settings), job.post),
    edit: (tool, job) => tool.connector.edit(makeApp(job.settings), job.post),
    remove: (tool, job) => tool.connector.remove(makeApp(job.settings), job.post),
    test: (tool, job, tests) => tests[job.name](makeTest(tool, job.settings)),
  };
  return async (tool, tests, job) => {
    const work = JSON.parse(job);
    try {
      const value = await jobs[work.kind](tool, work, tests);
      return JSON.stringify({ ok: true, value: value ?? null });
    } catch (e) {
      return JSON.stringify(explain(e));
    }
  };
})();
