/**
 * For AI apps that start a program on this computer instead of opening an address, such as Claude. It hands every line to the running app and
 * writes down the answer. The app itself has to be open. Settings, Other AI apps shows how to use it.
 */
import readline from "node:readline";

const { MARKETING_DESK_URL: url = "http://localhost:4600/mcp", MARKETING_DESK_KEY: key = "" } = process.env;
interface Message { id?: string | number | null; method?: string; params?: { name?: unknown; _meta?: Record<string, unknown> } }

const say = (answer: unknown) => void process.stdout.write(`${JSON.stringify(answer)}\n`);
const fail = (id: Message["id"], text: string) => { if (id !== undefined && id !== null) say({ jsonrpc: "2.0", id, error: { code: -32603, message: text } }); };
const plain = (s: string) => (/^[\x21-\x7e]+$/.test(s) ? s : `=?base64?${Buffer.from(s).toString("base64")}?=`);

async function send(line: string): Promise<void> {
  let m: Message;
  try { m = JSON.parse(line) as Message; } catch { return say({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "This line is not JSON." } }); }
  const version = m.params?._meta?.["io.modelcontextprotocol/protocolVersion"];
  const headers: Record<string, string> = { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${key}` };
  if (typeof version === "string") {
    headers["mcp-protocol-version"] = version;
    if (m.method) headers["mcp-method"] = m.method;
    if (typeof m.params?.name === "string") headers["mcp-name"] = plain(m.params.name);
  }
  let answer: Response;
  try {
    answer = await fetch(url, { method: "POST", headers, body: line, signal: AbortSignal.timeout(60_000) });
  } catch {
    return fail(m.id, "Marketing Desk is not open. Start it, then try again.");
  }
  if (answer.status === 202) return;
  const told = (await answer.json().catch(() => null)) as { id?: unknown; error?: { message?: string } } | null;
  if (!told || typeof told !== "object" || !("jsonrpc" in told)) return fail(m.id, `Marketing Desk answered with an error (${answer.status}).`);
  // A refusal before the request was read does not know its number.
  if (told.id === null && m.id !== undefined) return fail(m.id, told.error?.message ?? "Marketing Desk refused the request.");
  if (m.id !== undefined && m.id !== null) say(told);
}

for await (const line of readline.createInterface({ input: process.stdin, crlfDelay: Infinity })) if (line.trim()) void send(line);
