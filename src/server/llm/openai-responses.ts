import OpenAI from "openai";
import { toResponseInputItems } from "openai/lib/responses/ResponseInputItems";
import { LlmError } from "./errors.ts";
import { provider } from "./providers.ts";
import { answerSchema, jsonSchema } from "./schema.ts";
import { type LlmReply, type LlmRequest, rawOwner, roomFor, type Target, type Turn, type WebSearch } from "./types.ts";

const GROUP = "app";
type Item = OpenAI.Responses.ResponseInputItem;
type Output = OpenAI.Responses.ResponseOutputItem;

/** The app keeps the whole conversation itself, so every request carries all of it and OpenAI stores nothing. */
function toInput(system: string, turns: Turn[], owner: string, group?: string): Item[] {
  const out: Item[] = [{ role: "developer", content: system }];
  for (const turn of turns) {
    if (turn.role === "user") {
      out.push({
        role: "user",
        content: turn.images?.length || turn.papers?.length
          ? [
              ...(turn.papers ?? []).map((p) => ({ type: "input_file" as const, filename: p.name, file_data: `data:application/pdf;base64,${p.base64}` })),
              ...(turn.images ?? []).map((i) => ({ type: "input_image" as const, detail: "auto" as const, image_url: `data:${i.mime};base64,${i.base64}` })),
              { type: "input_text" as const, text: turn.text },
            ]
          : turn.text,
      });
    } else if (turn.role === "tool") {
      for (const r of turn.results) out.push({ type: "function_call_output", call_id: r.id, output: r.isError ? `Error: ${r.content}` : r.content });
    } else if (turn.raw?.from === owner) {
      // While a task runs, the reasoning has to come back together with the tool calls it led to.
      out.push(...toResponseInputItems(turn.raw.value as Output[]));
    } else {
      if (turn.text) out.push({ role: "assistant", content: turn.text });
      for (const c of turn.toolCalls) out.push({ type: "function_call", call_id: c.id, name: c.name, arguments: JSON.stringify(c.input), ...(group && { namespace: group }) });
    }
  }
  return out;
}

const isJson = (text: string): boolean => {
  try { return typeof JSON.parse(text) === "object"; } catch { return false; }
};

function problem(code: string | null | undefined, message: string): LlmError {
  const text = `${code ?? "error"}: ${message}`;
  return new LlmError(/rate_limit/.test(text) ? "rate" : /quota|billing/.test(text) ? "credit" : /^(server_error|error)/.test(text) ? "server" : "request", text);
}

/** OpenRouter has a search of its own for every model. The engine is named, because the one of Google has rules that this app cannot keep. */
const searchTool = (provider: string, s: WebSearch): OpenAI.Responses.Tool => provider === "openrouter"
  ? ({ type: "openrouter:web_search", parameters: { engine: "exa", max_results: 8, max_uses: s.most } } as unknown as OpenAI.Responses.Tool)
  : { type: "web_search", search_context_size: "low", user_location: { type: "approximate", ...(s.country && { country: s.country }), ...(s.timezone && { timezone: s.timezone }) } };

/** The pages that a search has shown to the model, and how often it searched. */
function searched(output: Output[], usage: unknown): Pick<LlmReply, "searches" | "sources"> {
  const own = output.flatMap((o) => (o.type === "web_search_call" && o.action?.type === "search" ? [o.action] : []));
  const cited = output.flatMap((o) => (o.type === "message" ? o.content : [])).flatMap((c) => (c.type === "output_text" ? c.annotations ?? [] : [])).flatMap((a) => (a.type === "url_citation" ? [a.url] : []));
  const counted = (usage as { server_tool_use_details?: { web_search_requests?: number } } | null | undefined)?.server_tool_use_details?.web_search_requests;
  return { searches: counted ?? own.length, sources: [...new Set([...own.flatMap((a) => (a.sources ?? []).flatMap((s) => ("url" in s && typeof s.url === "string" ? [s.url] : []))), ...cited])] };
}

/**
 * OpenAI's newer way to ask a model. Its newest models refuse tools in the older "chat completions".
 * Errors leave this function as they are. The adapter translates them.
 */
export async function askByResponses(client: OpenAI, t: Target, req: LlmRequest, effort: string | undefined): Promise<LlmReply> {
  const owner = rawOwner(t);
  const search = req.search?.most ? req.search : undefined;
  const { nativeJson, signIn } = provider(t.provider);
  // With a ChatGPT plan, tools have to come in a group, and the app may not set limits of its own.
  const plan = signIn === "plan";
  // Not "strict", because that forbids optional inputs. The app checks every input itself.
  const own = (req.tools ?? []).map((tool) => ({ type: "function" as const, name: tool.name, description: tool.description, parameters: jsonSchema(tool.schema, "input"), strict: false }));
  const tools = [
    ...(plan && own.length ? [{ type: "namespace" as const, name: GROUP, description: "What this app can do.", tools: own }] : own),
    ...(search ? [searchTool(t.provider, search)] : []),
  ];
  const stream = await client.responses.create(
    {
      model: t.model,
      input: toInput(req.system, req.turns, owner, plan ? GROUP : undefined),
      stream: true,
      store: false,
      ...(!plan && { max_output_tokens: roomFor(t.provider, req) }),
      ...(effort && { reasoning: { effort: effort as "high" } }),
      ...(tools.length && { tools }),
      ...(search && t.provider !== "openrouter" && { ...(!plan && { max_tool_calls: search.most }), include: ["web_search_call.action.sources" as const] }),
      ...(req.json && nativeJson && { text: { format: { type: "json_schema" as const, name: "answer", strict: true, schema: answerSchema(req.json) } } }),
    },
    { signal: req.signal },
  );

  let final: OpenAI.Responses.Response | null = null;
  let message = "";
  // The last event should hold everything. In case it does not, the pieces are kept as they come.
  const items = new Map<number, Output>(), written = new Map<string, string>();
  for await (const e of stream) {
    if (e.type === "response.output_text.delta") {
      // A model can write a remark, use a tool, and then write the answer. These are separate paragraphs.
      if (message && message !== e.item_id) req.onText?.("\n\n");
      message = e.item_id;
      written.set(e.item_id, (written.get(e.item_id) ?? "") + e.delta);
      req.onText?.(e.delta);
    } else if (e.type === "response.output_item.done") items.set(e.output_index, e.item);
    else if (e.type === "response.completed" || e.type === "response.incomplete") final = e.response;
    else if (e.type === "response.failed") throw problem(e.response.error?.code, e.response.error?.message ?? "The answer failed.");
    else if (e.type === "error") throw problem(e.code, e.message);
  }
  if (!final) throw new LlmError("network", "The answer ended before it was complete.");

  const output = final.output.length >= items.size ? final.output : [...items].toSorted(([a], [b]) => a - b).map(([, item]) => item);
  const parts = output.flatMap((o) => (o.type === "message" ? [o.content] : []));
  const texts = parts.map((content) => content.flatMap((c) => (c.type === "output_text" ? [c.text] : [])).join("")).filter(Boolean);
  if (!texts.length) texts.push(...[...written.values()].filter(Boolean));
  const refusal = parts.flat().flatMap((c) => (c.type === "refusal" ? [c.refusal] : [])).join("");
  const why = final.status === "incomplete" ? final.incomplete_details?.reason : null;
  const toolCalls = final.status === "completed"
    ? output.flatMap((o) => {
        if (o.type !== "function_call") return [];
        let input: unknown;
        try {
          input = JSON.parse(o.arguments || "{}");
        } catch {
          input = o.arguments; // fails the tool's own check, so the model is told to try again
        }
        return [{ id: o.call_id, name: o.name, input }];
      })
    : [];
  return {
    // With a search, a remark can come after the answer as well as before it.
    text: (req.json ? texts.findLast(isJson) ?? texts.at(-1) : texts.join("\n\n")) || refusal,
    toolCalls,
    stop: refusal || why === "content_filter" ? "refusal" : why === "max_output_tokens" ? "length" : toolCalls.length ? "tool" : final.status === "completed" ? "end" : "other",
    tokensIn: final.usage?.input_tokens ?? 0,
    tokensOut: final.usage?.output_tokens ?? 0,
    model: final.model || t.model,
    raw: { from: owner, value: output },
    ...(search && searched(output, final.usage)),
  };
}
