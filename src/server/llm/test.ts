import { deflateSync } from "node:zlib";
import { z } from "zod";
import type { Capabilities, CheckResult, TestReport } from "../../shared/types.ts";
import type { Ctx } from "../context.ts";
import { LlmError } from "./errors.ts";
import { adapterFor, type Llm, readJson } from "./service.ts";
import { jsonSchema } from "./schema.ts";
import type { LlmReply, LlmRequest } from "./types.ts";

/** A plain red square, made here so that the test needs no files and no internet address. */
export function redSquare(size = 64): string {
  const table = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
    let crc = 0xffffffff;
    for (const b of body) crc = table[(crc ^ b) & 255]! ^ (crc >>> 8);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE((crc ^ 0xffffffff) >>> 0, body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(size, 0);
  head.writeUInt32BE(size, 4);
  head.set([8, 2, 0, 0, 0], 8);
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(size * 3, Buffer.from([220, 20, 20]))]);
  const pixels = deflateSync(Buffer.concat(Array.from({ length: size }, () => row)));
  return Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), chunk("IHDR", head), chunk("IDAT", pixels), chunk("IEND", Buffer.alloc(0))]).toString("base64");
}

const LOCAL = new Set(["ollama", "lmstudio", "llamacpp", "vllm"]);

/** The six checks behind the Test button. Each result is reported as soon as it is known. */
export async function testConnection(ctx: Ctx, llm: Llm, id: number, onCheck: (check: CheckResult) => void): Promise<TestReport> {
  const target = { ...llm.target(id), capabilities: {} as Capabilities };
  const adapter = adapterFor(target.provider);
  const caps: Capabilities = {};
  const checks: CheckResult[] = [];
  const add = (idOf: CheckResult["id"], status: CheckResult["status"], message: string) => {
    const check = { id: idOf, status, message };
    checks.push(check);
    onCheck(check);
  };
  const call = async (req: Omit<LlmRequest, "signal" | "system"> & { system?: string }): Promise<LlmReply> => {
    const reply = await adapter.chat(target, { system: "You are being tested. Follow the instruction exactly.", maxTokens: 4000, ...req, signal: AbortSignal.timeout(90_000) });
    llm.record(id, "test", reply);
    return reply;
  };
  const finish = (summary: string): TestReport => {
    const report = { at: ctx.now(), ok: checks.every((c) => c.status !== "fail"), checks, summary };
    llm.saveTest(id, caps, report);
    return report;
  };
  const keyFine = target.account ? "You are signed in." : target.apiKey ? "The key is accepted." : "No key is needed.";
  const why = (e: unknown) => (e instanceof LlmError ? e.message : "Unexpected problem.");

  // 1 to 3. One real question answers three things: is the key accepted, does the model exist, does it reply.
  const effort = target.effort;
  target.effort = "auto";
  const started = performance.now();
  try {
    const reply = await call({ turns: [{ role: "user", text: "Reply with the single word: ready" }] });
    const seconds = ((performance.now() - started) / 1000).toFixed(1);
    add("key", "pass", keyFine);
    add("model", "pass", `${target.model} is available.`);
    if (!reply.text.trim()) {
      add("answer", "fail", reply.stop === "refusal" ? "The model declined a harmless question." : "The model sent an empty answer.");
      return finish("This model cannot be used yet.");
    }
    const { priceIn, priceOut } = llm.get(id);
    const cost = priceIn != null && priceOut != null ? (reply.tokensIn * priceIn + reply.tokensOut * priceOut) / 1e6 : null;
    add("answer", "pass", `It answered in ${seconds} seconds. ${cost === null ? (target.account ? "It counts towards your ChatGPT plan." : LOCAL.has(target.provider) ? "It runs without a fee per use." : "Add its price to see what it costs.") : `Cost: about $${cost.toFixed(5)}.`}`);
  } catch (e) {
    const kind = e instanceof LlmError ? e.kind : "server";
    const local = LOCAL.has(target.provider);
    if (kind === "auth") add("key", "fail", why(e));
    else if (kind === "model" || kind === "access") {
      add("key", "pass", keyFine);
      add("model", "fail", target.provider === "ollama" ? `Ollama does not have this model yet. Run: ollama pull ${target.model}` : why(e));
    } else if (kind === "credit" || kind === "rate" || kind === "limit") {
      add("key", "pass", keyFine);
      add("answer", "fail", why(e));
    } else if (kind === "network" && local) {
      add("key", "fail", "The program is not running, or it uses another address. Start it and try again.");
    } else add("answer", "fail", `${why(e)}${kind === "request" && e instanceof LlmError ? ` It said: ${e.detail}` : ""}`);
    return finish("This model cannot be used yet.");
  }

  // 4. Try each word for the chosen effort until one is accepted.
  if (effort === "auto") add("effort", "skip", "Effort is on Auto, so the model decides.");
  else {
    let accepted: string | null = null;
    let stopped: unknown;
    for (const word of adapter.effortWords(effort, target.model)) {
      target.effort = effort;
      target.capabilities = { effortWire: word };
      try {
        await call({ turns: [{ role: "user", text: "Reply with the single word: ready" }] });
        accepted = word;
        break;
      } catch (e) {
        if (!(e instanceof LlmError) || e.kind !== "request") {
          stopped = e;
          break;
        }
      }
    }
    if (stopped) {
      add("effort", "warn", `This could not be checked. ${why(stopped)}`);
      target.effort = "auto";
    } else {
      caps.effortWire = accepted;
      target.capabilities = { ...caps };
      add("effort", accepted ? "pass" : "warn", accepted ? `The provider accepted the effort setting (it calls it "${accepted.toLowerCase()}").` : "This model has no such effort setting. The app will leave it out.");
    }
  }

  // 5. Tools are needed by the chat agent. The chosen effort is kept on, because some models refuse the two together.
  const weather = z.object({ city: z.string().describe("City name") });
  const askTool = () =>
    call({
      turns: [{ role: "user", text: "Use the get_weather tool to look up the weather in Lisbon." }],
      tools: [{ name: "get_weather", description: "Get the current weather for a city.", schema: weather }],
    });
  try {
    let reply: LlmReply;
    try {
      reply = await askTool();
    } catch (e) {
      if (!(e instanceof LlmError) || e.kind !== "request" || !caps.effortWire) throw e;
      caps.effortWire = null;
      target.capabilities = { ...caps };
      reply = await askTool();
      const at = checks.findIndex((c) => c.id === "effort");
      checks[at] = { id: "effort", status: "warn", message: "This model does not accept the effort setting together with tools. The app will leave it out." };
      onCheck(checks[at]!);
    }
    const used = reply.toolCalls.find((c) => c.name === "get_weather");
    caps.tools = !!used && weather.safeParse(used.input).success;
    add("tools", caps.tools ? "pass" : "fail", caps.tools ? "It can use tools, so it can run the chat agent." : "It did not use a tool correctly. It can write posts, but it cannot run the chat agent.");
  } catch (e) {
    caps.tools = e instanceof LlmError && e.kind === "request" ? false : undefined;
    add("tools", "fail", caps.tools === false ? "This model does not support tools. It can write posts, but it cannot run the chat agent." : why(e));
  }

  // 6. Structured data is needed for writing posts. Reading images is useful but optional.
  const shape = z.object({ product: z.string(), price: z.number() });
  try {
    const reply = await call({
      system: `Reply with one JSON object and nothing else. It must match this JSON Schema:\n${JSON.stringify(jsonSchema(shape))}`,
      turns: [{ role: "user", text: "Product: blue mug. Price: 12.50 euros." }],
      json: shape,
    });
    const data = readJson(reply.text, shape);
    caps.json = data.ok && data.value.price === 12.5;
  } catch {
    caps.json = false;
  }
  try {
    const reply = await call({ turns: [{ role: "user", text: "What colour is this square? Answer with one word.", images: [{ mime: "image/png", base64: redSquare() }] }] });
    caps.vision = /\bred\b/i.test(reply.text);
  } catch {
    caps.vision = false;
  }
  if (!caps.json) add("data", "fail", "It did not return structured data correctly, so the Write button may fail. A stronger model is better.");
  else add("data", caps.vision ? "pass" : "warn", caps.vision ? "It returns structured data and can read images." : "It returns structured data. It cannot read images, which is fine for writing.");

  return finish(
    caps.tools && caps.json ? "Ready for every job." : caps.json ? "Good for writing. Choose another model for the chat agent." : caps.tools ? "Good for chat. Choose another model for the Write button." : "This model is too limited for this app.",
  );
}
