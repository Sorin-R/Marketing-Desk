import { connectAccount } from "../../src/server/accounts.ts";
import { Llm } from "../../src/server/llm/service.ts";
import { readExample } from "../../src/server/tools/agent-tools.ts";
import { readPackage } from "../../src/server/tools/package.ts";
import { Tools } from "../../src/server/tools/service.ts";
import { describeAccess } from "../../src/shared/tools.ts";
import { later, testApp } from "./app.ts";
import { mailServer } from "./fake-services.ts";

export async function workshop(options: Parameters<typeof testApp>[0] = {}) {
  const ctx = testApp({ allowPrivatePages: true, ...options });
  const llm = new Llm(ctx);
  const tools = new Tools(ctx, llm);
  later(() => tools.stop());
  const keep = (id: string) => tools.keep(id, tools.detail(id).draft!, describeAccess(tools.detail(id).draftManifest!));
  return { ctx, llm, tools, keep };
}

/** Connects a mail account that ends in a mail server of the test. */
export async function withMail(ctx: Awaited<ReturnType<typeof workshop>>["ctx"], ...how: Parameters<typeof mailServer>) {
  const mail = await mailServer(...how);
  later(mail.close);
  await connectAccount(ctx, "email", { host: "127.0.0.1", port: String(mail.port), from: "owner@shop.example", fromName: "Lunch Corner", address: "1 Main St" });
  return mail;
}

export const promotions = () => readExample("email-promotions");

/** A small code tool with one action, for trying one rule at a time. */
export function small(o: { id?: string; action?: string; view?: string; sample?: string; test?: string; permissions?: object; sends?: boolean; input?: object[]; settings?: object[]; schedules?: object[] } = {}) {
  return readPackage({
    manifest: { format: 1, id: o.id ?? "small", name: "Small tool", description: "A tool for tests.", kind: "code", permissions: o.permissions ?? {}, settings: o.settings ?? [], pages: [{ id: "main", title: "Main" }], schedules: o.schedules ?? [], actions: [{ id: "go", title: "Go", description: "Does the work.", ...(o.sends && { sends: true }), input: o.input ?? [] }] },
    code: `export default { async view(app, { page, params }) { ${o.view ?? 'return [{ type: "text", text: "Hello" }];'} }, actions: { async go(app, input) { ${o.action ?? 'return "ok";'} } }${o.sample ? `, async sample(app) { ${o.sample} }` : ""} };`,
    tests: `export default { async "works"(t) { ${o.test ?? 'await t.run("go");'} } };`,
  });
}
