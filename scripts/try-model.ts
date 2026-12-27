/** Developer helper: node scripts/try-model.ts PROVIDER MODEL [EFFORT]. Reads the key from LLM_KEY. */
import { createHub, type Ctx } from "../src/server/context.ts";
import { openDb, SHARED } from "../src/server/db.ts";
import { loadEnv } from "../src/server/env.ts";
import { Llm } from "../src/server/llm/service.ts";
import { testConnection } from "../src/server/llm/test.ts";
import { Vault } from "../src/server/vault.ts";
import type { Effort } from "../src/shared/types.ts";

const [provider = "ollama", model = "", effort = "auto"] = process.argv.slice(2);
const hub = createHub(loadEnv(), openDb(":memory:", SHARED), { vault: new Vault(Buffer.alloc(32, 1)) });
const ctx: Ctx = { ...hub, hub, business: "trial", db: openDb(":memory:") };
const llm = new Llm(ctx);
const c = llm.create({ provider, model, effort: effort as Effort, apiKey: process.env.LLM_KEY });
const report = await testConnection(ctx, llm, c.id, (check) => console.log(check.status.padEnd(5), check.id.padEnd(7), check.message));
console.log(report.ok ? "OK" : "NOT OK", "-", report.summary, llm.get(c.id).capabilities, llm.get(c.id).tokensThisMonth, "tokens");
