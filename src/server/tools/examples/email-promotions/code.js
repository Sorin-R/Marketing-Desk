const SHOWN = 200;

const clean = (address) => String(address).trim().toLowerCase();
const valid = (address) => /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]{2,}$/.test(address);

async function promotion(app, id) {
  const p = await app.data("promotions").get(id);
  if (!p) app.fail("This promotion no longer exists.");
  return p;
}

/** The people a promotion goes to. Only those who agreed. */
const people = (app, group) => app.data("contacts").list({ where: group ? { agreed: true, group } : { agreed: true } });

async function groups(app) {
  const names = [...new Set((await people(app)).map((c) => c.group).filter(Boolean))].sort();
  return [{ value: "", label: "Everyone" }, ...names.map((g) => ({ value: g, label: g }))];
}

const letter = (app, p) => (app.settings.signature ? `${p.text}\n\n${app.settings.signature}` : p.text);

async function addPerson(app, c) {
  const email = clean(c.email);
  if (!valid(email)) return "invalid";
  const contacts = app.data("contacts");
  const old = (await contacts.list({ where: { email }, limit: 1 }))[0];
  const value = { email, name: (c.name || old?.name || "").trim(), group: (c.group || old?.group || "").trim(), source: c.source, agreed: true, added: old?.added ?? app.now() };
  await (old ? contacts.put(old.id, value) : contacts.add(value));
  return old ? "updated" : "added";
}

const pages = {
  async promotions(app) {
    const list = await app.data("promotions").list({ sort: "changed", desc: true, limit: SHOWN });
    const rows = [];
    let sent = 0;
    for (const p of list) {
      const s = p.sentAt ? await app.email.status(p.id) : null;
      sent += s?.sent ?? 0;
      rows.push({ subject: p.subject, state: !s ? "Draft" : s.waiting ? `Sending, ${s.waiting} waiting` : "Sent", people: s ? s.sent : "", date: app.format(p.sentAt ?? p.changed, "date"), buttons: [{ label: "Open", page: "promotion", params: { id: p.id } }] });
    }
    return [
      { type: "stats", items: [{ label: "Contacts who agreed", value: await app.data("contacts").count({ agreed: true }) }, { label: "Emails sent", value: sent }, { label: "Asked for no more", value: (await app.email.optedOut()).length }] },
      { type: "table", title: "Promotions", columns: [{ key: "subject", label: "Subject" }, { key: "state", label: "State" }, { key: "people", label: "Received by" }, { key: "date", label: "Date" }], rows, empty: "No promotions yet. Write the first one below." },
      { type: "form", title: "Let the AI write a draft", action: "write_with_ai", submit: "Write a draft" },
      { type: "buttons", items: [{ label: "Write it myself", page: "edit" }] },
    ];
  },

  async edit(app, params) {
    const p = params.id ? await promotion(app, params.id) : { subject: "", text: "Hello {{name}},\n\n" };
    return [{ type: "form", title: params.id ? "Change the promotion" : "New promotion", action: "save_promotion", submit: "Save", values: { subject: p.subject, text: p.text }, fixed: { id: params.id ?? "" } }];
  },

  async promotion(app, params) {
    const p = await promotion(app, params.id);
    const card = { type: "card", title: p.subject, text: letter(app, p) };
    if (!p.sentAt) {
      const count = (await people(app)).length;
      return [
        card,
        { type: "buttons", items: [{ label: "Change", page: "edit", params: { id: p.id } }, { label: "Send a test to myself", action: "send_test", input: { id: p.id } }, { label: "Delete", action: "delete_promotion", input: { id: p.id }, style: "danger", ask: "Delete this promotion?" }] },
        count
          ? { type: "form", title: "Send it", action: "send_promotion", submit: "Send promotion", fixed: { id: p.id }, options: { group: await groups(app) } }
          : { type: "notice", tone: "info", text: "Add contacts first. Then you can send this promotion." },
      ];
    }
    const s = await app.email.status(p.id);
    const problems = (await app.email.recipients(p.id)).filter((r) => r.status === "failed" || r.status === "unknown");
    return [
      { type: "notice", tone: s.waiting ? "info" : "good", text: s.waiting ? `Sending. ${s.waiting} of ${s.total} emails are still waiting.` : `Finished on ${app.format(p.sentAt, "date")}.` },
      { type: "stats", items: [{ label: "Sent", value: s.sent }, { label: "Waiting", value: s.waiting }, { label: "Not delivered", value: s.failed + s.unknown }, { label: "Asked for no more", value: s.optedOut }] },
      card,
      ...(problems.length ? [{ type: "table", title: "Not delivered", columns: [{ key: "to", label: "Address" }, { key: "error", label: "Reason" }], rows: problems.slice(0, SHOWN) }] : []),
      ...(s.waiting ? [{ type: "buttons", items: [{ label: "Stop sending", action: "stop_promotion", input: { id: p.id }, style: "danger", ask: "Stop sending? People who already have the email keep it." }] }] : []),
    ];
  },

  async contacts(app, params) {
    const contacts = app.data("contacts");
    const list = await contacts.list({ search: params.search, sort: "email", limit: SHOWN });
    const total = await contacts.count();
    const out = new Set(await app.email.optedOut());
    return [
      { type: "form", action: "find_contact", submit: "Search", values: { search: params.search ?? "" } },
      {
        type: "table", title: params.search ? `Contacts with “${params.search}”` : `Contacts (${total})`, empty: params.search ? "Nobody found." : "No contacts yet.",
        columns: [{ key: "email", label: "Address" }, { key: "name", label: "Name" }, { key: "group", label: "Group" }, { key: "state", label: "Email" }, { key: "source", label: "How they agreed" }],
        rows: list.map((c) => ({ ...c, state: out.has(c.email) ? "No more email" : "Agreed", buttons: [{ label: "Delete", action: "delete_contact", input: { id: c.id }, style: "danger", ask: `Delete ${c.email}?` }] })),
      },
      ...(list.length === SHOWN ? [{ type: "text", text: `Only the first ${SHOWN} are shown. Search to find someone else.` }] : []),
      { type: "form", title: "Add a contact", action: "add_contact", submit: "Add" },
      { type: "form", title: "Add many contacts", action: "import_contacts", submit: "Add all" },
    ];
  },
};

const actions = {
  async write_with_ai(app, input) {
    const r = await app.ai.json({
      instructions: "Write one promotional email for this business. Start with a greeting that contains {{name}} exactly like this. Keep it under 120 words, with one clear next step. The subject has at most 60 characters. No signature.",
      input: input.idea,
      example: { subject: "Fresh soup every Friday", text: "Hello {{name}},\n\n..." },
    });
    if (!r.subject || !r.text) app.fail("The AI did not write a usable text. Try again with a few more details.");
    const p = await app.data("promotions").add({ subject: String(r.subject), text: String(r.text), changed: app.now(), sentAt: null });
    return { message: "The draft is ready. Please check every fact before you send it.", page: "promotion", params: { id: p.id } };
  },

  async save_promotion(app, input) {
    const promotions = app.data("promotions");
    const value = { subject: input.subject.trim(), text: input.text.trim(), changed: app.now(), sentAt: null };
    if (input.id && (await promotion(app, input.id)).sentAt) app.fail("This promotion was already sent. Write a new one.");
    const p = input.id ? await promotions.put(input.id, value) : await promotions.add(value);
    return { message: "Saved.", page: "promotion", params: { id: p.id } };
  },

  async send_test(app, input) {
    const p = await promotion(app, input.id);
    const { to } = await app.email.test({ subject: p.subject.replaceAll("{{name}}", "Ana"), text: letter(app, p).replaceAll("{{name}}", "Ana") });
    return `The test email went to ${to}.`;
  },

  async send_promotion(app, input) {
    const p = await promotion(app, input.id);
    if (p.sentAt) app.fail("This promotion was already sent.");
    const list = await people(app, input.group);
    if (!list.length) app.fail("Nobody in this group agreed to receive email.");
    const r = await app.email.queue({ campaign: p.id, subject: p.subject, text: letter(app, p), letters: list.map((c) => ({ to: c.email, name: c.name, agreed: c.agreed })) });
    if (!r.queued) app.fail("Nobody is left to send to. Everyone in this group asked for no more email.");
    await app.data("promotions").update(p.id, { sentAt: app.now(), group: input.group });
    return { message: `${r.queued} ${r.queued === 1 ? "email is" : "emails are"} on the way.${r.skipped.length ? ` ${r.skipped.length} left out.` : ""}`, page: "promotion", params: { id: p.id } };
  },

  async stop_promotion(app, input) {
    return `${await app.email.cancel(input.id)} emails were stopped.`;
  },

  async delete_promotion(app, input) {
    if ((await promotion(app, input.id)).sentAt) app.fail("A promotion that was sent stays in the list.");
    await app.data("promotions").remove(input.id);
    return { message: "Deleted.", page: "promotions" };
  },

  async add_contact(app, input) {
    const r = await addPerson(app, input);
    if (r === "invalid") app.fail(`This is not a valid email address: ${input.email}`);
    return { message: r === "added" ? "Added." : "This person was already there and is updated.", page: "contacts" };
  },

  async import_contacts(app, input) {
    const count = { added: 0, updated: 0, invalid: 0 };
    const wrong = [];
    for (const line of input.list.split(/\r?\n/)) {
      if (!line.trim()) continue;
      const [email, ...name] = line.split(/[,;\t]/);
      const r = await addPerson(app, { email, name: name.join(" ").trim(), group: input.group, source: input.source });
      count[r]++;
      if (r === "invalid") wrong.push(line.trim().slice(0, 60));
    }
    return { message: `${count.added} added, ${count.updated} updated.${wrong.length ? ` ${wrong.length} not understood: ${wrong.slice(0, 5).join(" | ")}` : ""}`, page: "contacts" };
  },

  async find_contact(app, input) {
    return { message: input.search ? "Search finished." : "All contacts.", page: "contacts", params: { search: input.search } };
  },

  async delete_contact(app, input) {
    await app.data("contacts").remove(input.id);
    return { message: "Deleted.", page: "contacts" };
  },
};

export default {
  view: (app, { page, params }) => pages[page](app, params),
  actions,

  /** Invented people and one draft, so that the owner can try the tool at once. */
  async sample(app) {
    await app.data("contacts").addMany([
      { email: "ana@example.com", name: "Ana", group: "Regular customers", source: "Invented", agreed: true, added: app.now() },
      { email: "dan@example.com", name: "Dan", group: "Regular customers", source: "Invented", agreed: true, added: app.now() },
      { email: "mia@example.com", name: "Mia", group: "New customers", source: "Invented", agreed: true, added: app.now() },
    ]);
    await app.data("promotions").add({ subject: "A small thank-you", text: "Hello {{name}},\n\nthis Friday you get 10% off everything in our shop. Just show this email.\n\nSee you soon!", changed: app.now(), sentAt: null });
  },
};
