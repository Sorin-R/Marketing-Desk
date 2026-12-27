const person = (email, name, group = "") => ({ email, name, group, source: "Test", agreed: true });
const draft = async (t) => (await t.run("save_promotion", { subject: "Soup for {{name}}", text: "Hello {{name}}, come on Friday." })).params.id;

export default {
  async "sends one letter to everyone who agreed, with their name"(t) {
    await t.run("add_contact", person("Ana@Example.com", "Ana"));
    await t.run("add_contact", person("dan@example.com", "Dan"));
    const id = await draft(t);
    const r = await t.run("send_promotion", { id });
    t.includes(r.message, "2 emails");
    const mails = await t.emails();
    t.equal(mails.map((m) => m.to), ["ana@example.com", "dan@example.com"]);
    t.equal(mails[0].subject, "Soup for Ana");
    t.includes(mails[1].text, "Hello Dan");
    await t.deliver();
    t.includes(await t.page("promotion", { id }), "Finished");
  },

  async "leaves out people who said stop, and other groups"(t) {
    await t.run("import_contacts", { list: "a@example.com, A\nb@example.com, B\nnonsense", group: "Shop", source: "Test", agreed: true });
    await t.run("add_contact", person("c@example.com", "C", "Web"));
    await t.optOut("a@example.com");
    await t.run("send_promotion", { id: await draft(t), group: "Shop" });
    t.equal((await t.emails()).map((m) => m.to), ["b@example.com"]);
  },

  async "needs the agreement of each person"(t) {
    await t.fails(() => t.run("add_contact", { email: "x@example.com", source: "Test", agreed: false }), "agreed");
    await t.fails(() => t.run("add_contact", person("not an address", "X")), "valid");
    await t.fails(async () => t.run("send_promotion", { id: await draft(t) }), "agreed");
    t.equal(await t.emails(), []);
  },

  async "never sends the same promotion twice"(t) {
    await t.run("add_contact", person("a@example.com", "A"));
    const id = await draft(t);
    await t.run("send_promotion", { id });
    await t.fails(() => t.run("send_promotion", { id }), "already sent");
    await t.fails(() => t.run("save_promotion", { id, subject: "New", text: "New" }), "already sent");
    await t.fails(() => t.run("delete_promotion", { id }), "stays");
    t.equal((await t.emails()).length, 1);
    t.includes(await t.run("stop_promotion", { id }), "1 emails");
  },

  async "sends a test only to the owner, with the signature"(t) {
    await t.settings({ signature: "Maria, 0700 000 000" });
    await t.run("add_contact", person("a@example.com", "A"));
    await t.run("send_test", { id: await draft(t) });
    const [mail, ...more] = await t.emails();
    t.equal(more, []);
    t.ok(mail.test);
    t.includes(mail.text, "Maria, 0700");
  },

  async "writes a draft with the AI, and drafts can be changed and deleted"(t) {
    await t.aiAnswers({ subject: "Soup week", text: "Hello {{name}},\n\nsoup is back." });
    const { params } = await t.run("write_with_ai", { idea: "Soup is back" });
    t.includes(await t.page("promotion", params), "Soup week");
    t.includes(await t.page("edit", params), "soup is back");
    await t.run("delete_promotion", params);
    t.excludes(await t.page("promotions"), "Soup week");
  },

  async "finds and deletes contacts"(t) {
    await t.run("add_contact", person("ana@example.com", "Ana"));
    await t.run("add_contact", person("dan@example.com", "Dan"));
    const { page, params } = await t.run("find_contact", { search: "dan" });
    const table = (await t.page(page, params)).find((b) => b.type === "table");
    t.equal(table.rows.map((r) => r.email), ["dan@example.com"]);
    await t.run("delete_contact", table.rows[0].buttons[0].input);
    t.excludes(await t.page("contacts"), "dan@example.com");
  },
};
