import { expect, test } from "vitest";
import { all, run } from "../src/server/db.ts";
import { hearChat, howItHears } from "../src/server/llm/speech.ts";
import { Llm } from "../src/server/llm/service.ts";
import { writeWav } from "../src/server/llm/voice.ts";
import { putIn } from "../src/shared/chats.ts";
import { MOST_SAID, wavOf } from "../src/shared/sound.ts";
import { later, testApp } from "./helpers/app.ts";
import { openAiVoice, reply, serve } from "./helpers/fake-services.ts";
import { site } from "./helpers/site.ts";

const said = (seconds: number) => wavOf(new Float32Array(16_000 * seconds).fill(0.1), 16_000);
async function ears(say: () => string | number = () => "A post about soup, please. ") {
  const recordings: { name: string; type: string; size: number; keywords: string[] }[] = [], hears = openAiVoice(say, recordings);
  const server = await serve(async (req, res) => { if (!(await hears(req, res))) reply(res, 404, { error: { message: "Not found" } }); });
  later(() => server.close());
  return { recordings, url: `${server.url}/v1` };
}

test("spoken words are written down, and their price counts like that of a picture or a voice", async () => {
  const { recordings, url } = await ears(), ctx = testApp(), llm = new Llm(ctx);
  expect(howItHears(llm)).toBeNull();
  await expect(hearChat(llm, said(2), [])).rejects.toThrow(/API key of OpenAI or Google Gemini\. A ChatGPT plan cannot do it/);
  const { id } = llm.create({ provider: "openai", baseUrl: url, apiKey: "k-0123456789", model: "gpt-x", effort: "auto", priceIn: 1, priceOut: 1, monthlyLimit: 0.01 });
  expect(howItHears(llm)).toEqual({ name: "OpenAI", perMinute: 0.0045 });
  expect(await hearChat(llm, said(3), ["Corner <Kitchen>"])).toBe("A post about soup, please.");
  expect(recordings).toEqual([{ name: "voice.wav", type: "audio/wav", size: 44 + 3 * 32_000, keywords: ["Corner Kitchen"] }]);
  // The pretended service says 12 seconds.
  expect(all(ctx.hub.db, "SELECT connection_id, model, purpose, round(cost, 6) cost, business FROM llm_usage")).toEqual([{ connection_id: id, model: "gpt-transcribe", purpose: "voice", cost: 0.0009, business: ctx.business }]);
  // Stopped before the money is spent.
  await expect(hearChat(llm, said(180), [])).rejects.toThrow(/monthly spending limit/);
  expect(recordings).toHaveLength(1);
});

test("a recording that is empty, too long or no sound is refused before it costs anything", async () => {
  const { recordings, url } = await ears(), llm = new Llm(testApp());
  llm.create({ provider: "openai", baseUrl: url, apiKey: "k-0123456789", model: "gpt-x", effort: "auto" });
  await expect(hearChat(llm, Buffer.from("OggS not a wav"), [])).rejects.toThrow(/not a recording/);
  await expect(hearChat(llm, writeWav({ rate: 16_000, bytes: Buffer.alloc(200) }), [])).rejects.toThrow(/Nothing was heard/);
  await expect(hearChat(llm, said(MOST_SAID + 5), [])).rejects.toThrow(/five minutes/);
  expect(recordings).toEqual([]);
});

test("a ChatGPT plan alone cannot listen", () => {
  const ctx = testApp(), llm = new Llm(ctx);
  run(ctx.hub.db, "INSERT INTO llm_connections (provider, label, base_url, model, created_at) VALUES ('chatgpt', 'Plan', 'https://api.openai.com/v1', 'gpt-x', 1)");
  expect(howItHears(llm)).toBeNull();
});

test("over the web: only the words come back, nothing is sent to the assistant, and only the owner may do it", async () => {
  const w = site(), { url } = await ears();
  await w.login();
  expect((await w.call("GET", "/api/chats/voice")).json).toBeNull();
  await w.call("POST", "/api/llm/connections", { provider: "openai", baseUrl: url, apiKey: "k-0123456789", model: "gpt-x", effort: "auto" });
  const form = () => { const f = new FormData(); f.set("file", new File([said(100)], "speech.wav")); return f; };
  // 100 seconds are more than the usual limit of a request.
  expect((await w.call("POST", "/api/chats/voice", form())).json).toEqual({ text: "A post about soup, please." });
  expect((await w.call("GET", "/api/chats")).json).toEqual([]);
  expect((await w.call("POST", "/api/chats/voice", new FormData())).json.error).toBe("Choose a file.");
  w.forget();
  expect((await w.call("POST", "/api/chats/voice", form())).status).toBe(401);
});

test("the words go where the cursor is", () => {
  expect(putIn("", 0, "Hello.")).toEqual({ text: "Hello.", at: 6 });
  expect(putIn("Make a post", 11, "about soup")).toEqual({ text: "Make a post about soup", at: 22 });
  expect(putIn("Make  today", 5, "a post")).toEqual({ text: "Make a post today", at: 11 });
  expect(putIn("Make a post.", 11, "about soup")).toEqual({ text: "Make a post about soup.", at: 22 });
  expect(putIn("One\ntwo", 4, "and")).toEqual({ text: "One\nand two", at: 7 });
});
