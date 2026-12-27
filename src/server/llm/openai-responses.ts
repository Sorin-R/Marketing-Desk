import OpenAI from "openai";
import { toResponseInputItems } from "openai/lib/responses/ResponseInputItems";
import { LlmError } from "./errors.ts";
import { answerSchema, jsonSchema } from "./schema.ts";
import { type LlmReply, type LlmRequest, rawOwner, roomFor, type Target, type Turn } from "./types.ts";

type Item = OpenAI.Responses.ResponseInputItem;
type Output = OpenAI.Responses.ResponseOutputItem;

/** The app keeps the whole conversation itself, so every request carries all of it and OpenAI stores nothing. */
function toInput(system: string, turns: Turn[], owner: string): Item[] {
  const out: Item[] = [{ role: "developer", content: system }];
  for (const turn of turns) {
    if (turn.role === "user") {
      out.push({
        role: "user",
        content: turn.images?.length
          ? [
              ...turn.images.map((i) => ({ type: "input_image" as const, detail: "auto" as const, image_url: `data:${i.mime};base64,${i.base64}` })),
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
      for (const c of turn.toolCalls) out.push({ type: "function_call", call_id: c.id, name: c.name, arguments: JSON.stringify(c.input) });
    }
  }
  return out;
}

function problem(code: string | null | undefined, message: string): LlmError {
  const text = `${code ?? "error"}: ${message}`;
  return new LlmError(/rate_limit/.test(text) ? "rate" : /quota|billing/.test(text) ? "credit" : /^(server_error|error)/.test(text) ? "server" : "request", text);
}

/**
 * OpenAI's newer way to ask a model. Its newest models refuse tools in the older "chat completions".
 * Errors leave this function as they are. The adapter translates them.
 */
export async function askByResponses(client: OpenAI, t: Target, req: LlmRequest, effort: string | undefined): Promise<LlmReply> {
  const owner = rawOwner(t);
  const stream = await client.responses.create(
    {
      model: t.model,
      input: toInput(req.system, req.turns, owner),
      stream: true,
      store: false,
      max_output_tokens: roomFor(t.provider, req),
      ...(effort && { reasoning: { effort: effort as "high" } }),
      ...(req.tools?.length && {
        // Not "strict", because that forbids optional inputs. The app checks every input itself.
        tools: req.tools.map((tool) => ({ type: "function" as const, name: tool.name, description: tool.description, parameters: jsonSchema(tool.schema, "input"), strict: false })),
      }),
      ...(req.json && { text: { format: { type: "json_schema" as const, name: "answer", strict: true, schema: answerSchema(req.json) } } }),
    },
    { signal: req.signal },
  );

  let final: OpenAI.Responses.Response | null = null;
  let message = "";
  for await (const e of stream) {
    if (e.type === "response.output_text.delta") {
      // A model can write a remark, use a tool, and then write the answer. These are separate paragraphs.
      if (message && message !== e.item_id) req.onText?.("\n\n");
      message = e.item_id;
      req.onText?.(e.delta);
    } else if (e.type === "response.completed" || e.type === "response.incomplete") final = e.response;
    else if (e.type === "response.failed") throw problem(e.response.error?.code, e.response.error?.message ?? "The answer failed.");
    else if (e.type === "error") throw problem(e.code, e.message);
  }
  if (!final) throw new LlmError("network", "The answer ended before it was complete.");

  const parts = final.output.flatMap((o) => (o.type === "message" ? [o.content] : []));
  const texts = parts.map((content) => content.flatMap((c) => (c.type === "output_text" ? [c.text] : [])).join("")).filter(Boolean);
  const refusal = parts.flat().flatMap((c) => (c.type === "refusal" ? [c.refusal] : [])).join("");
  const why = final.status === "incomplete" ? final.incomplete_details?.reason : null;
  const toolCalls = final.status === "completed"
    ? final.output.flatMap((o) => {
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
    text: (req.json ? texts.at(-1) : texts.join("\n\n")) || refusal,
    toolCalls,
    stop: refusal || why === "content_filter" ? "refusal" : why === "max_output_tokens" ? "length" : toolCalls.length ? "tool" : final.status === "completed" ? "end" : "other",
    tokensIn: final.usage?.input_tokens ?? 0,
    tokensOut: final.usage?.output_tokens ?? 0,
    model: final.model || t.model,
    raw: { from: owner, value: final.output },
  };
}
