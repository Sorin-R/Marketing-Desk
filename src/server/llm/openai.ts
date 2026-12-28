import OpenAI from "openai";
import { answerSchema, jsonSchema } from "./schema.ts";
import type { Effort, ModelInfo } from "../../shared/types.ts";
import { LlmError, toLlmError } from "./errors.ts";
import { askByResponses } from "./openai-responses.ts";
import { provider } from "./providers.ts";
import { type Adapter, effortWord, type LlmReply, type LlmRequest, rawOwner, roomFor, type Target, type Turn } from "./types.ts";

type Message = OpenAI.Chat.Completions.ChatCompletionMessageParam;

function client(t: Target): OpenAI {
  // The SDK insists on a key, and programs on the user's computer ignore it.
  return new OpenAI({ apiKey: t.apiKey || "none", baseURL: t.baseUrl, timeout: 300_000, organization: null, project: null });
}

function toMessages(system: string, turns: Turn[], owner: string): Message[] {
  const out: Message[] = [{ role: "system", content: system }];
  for (const turn of turns) {
    if (turn.role === "user") {
      out.push({
        role: "user",
        content: turn.images?.length || turn.papers?.length
          ? [
              ...(turn.papers ?? []).map((p) => ({ type: "file" as const, file: { filename: p.name, file_data: `data:application/pdf;base64,${p.base64}` } })),
              ...(turn.images ?? []).map((i) => ({ type: "image_url" as const, image_url: { url: `data:${i.mime};base64,${i.base64}` } })),
              { type: "text" as const, text: turn.text },
            ]
          : turn.text,
      });
    } else if (turn.role === "tool") {
      for (const r of turn.results) out.push({ role: "tool", tool_call_id: r.id, content: r.isError ? `Error: ${r.content}` : r.content });
    } else if (turn.raw?.from === owner) {
      out.push(turn.raw.value as Message);
    } else {
      out.push({
        role: "assistant",
        content: turn.text || null,
        ...(turn.toolCalls.length && {
          tool_calls: turn.toolCalls.map((c) => ({
            id: c.id, type: "function" as const, function: { name: c.name, arguments: JSON.stringify(c.input) },
          })),
        }),
      });
    }
  }
  return out;
}

/** Some local models write their reasoning into the answer. */
export function withoutThinking(text: string): string {
  return text.replace(/^\s*<think(ing)?>[\s\S]*?<\/think(ing)?>\s*/i, "");
}

/** US dollars per million tokens, from OpenAI's public price list, read on 23 December 2026. */
const PRICES: Record<string, [number, number]> = {
  "gpt-6.3-astra": [8, 40], "gpt-6.2-astra": [8, 40], "gpt-6-astra": [10, 50],
  "gpt-6.2-sol": [2, 10], "gpt-6.1-sol": [2, 10], "gpt-6-sol": [2, 10], "gpt-6.1-terra": [1, 5], "gpt-6-luna": [0.1, 0.5],
  "gpt-5.6-sol": [5, 30], "gpt-5.6-terra": [2, 12], "gpt-5.6-luna": [0.2, 1.2], "gpt-5.5": [5, 30], "gpt-5.5-pro": [30, 180],
  "gpt-5.4": [2.5, 15], "gpt-5.4-pro": [30, 180], "gpt-5.4-mini": [0.75, 4.5], "gpt-5.2": [1.75, 14], "gpt-5.2-pro": [21, 168],
};

const price = (v: unknown) => (typeof v === "string" && Number.isFinite(+v) && +v >= 0 ? +(+v * 1e6).toPrecision(6) : undefined);

export const openai: Adapter = {
  effortWords: (effort) => (effort === "auto" ? [] : effort === "maximum" ? ["max", "xhigh", "high"] : [effort]),

  async models(t, signal) {
    try {
      const body = await client(t).get<unknown>("/models", { signal });
      // Most providers answer { data: [...] }. Together answers with the list itself.
      const list = Array.isArray(body) ? body : ((body as { data?: unknown }).data ?? []);
      if (!Array.isArray(list)) throw new LlmError("server", "The model list has an unknown format");
      return (list as Record<string, unknown>[])
        .filter((m) => typeof m.id === "string")
        .map((m): ModelInfo => {
          const params = m.supported_parameters;
          const pricing = m.pricing as Record<string, unknown> | undefined;
          // A name can end in its date, such as "-2026-05-18". The price is the same.
          const listed = t.provider === "openai" ? PRICES[(m.id as string).replace(/-\d{4}-\d{2}-\d{2}$/, "")] : undefined;
          return {
            id: m.id as string,
            name: typeof m.name === "string" ? m.name : (m.id as string),
            ...(Array.isArray(params) && { efforts: (params.includes("reasoning") ? ["auto", "low", "medium", "high", "maximum"] : ["auto"]) as Effort[] }),
            priceIn: price(pricing?.prompt) ?? listed?.[0],
            priceOut: price(pricing?.completion) ?? listed?.[1],
            ...(t.provider === "openai" && typeof m.created === "number" && { created: m.created }),
          };
        })
        .sort((a, b) => (b.created ?? 0) - (a.created ?? 0) || a.name.localeCompare(b.name));
    } catch (e) {
      throw toLlmError(e, t.apiKey, signal);
    }
  },

  async chat(t: Target, req: LlmRequest): Promise<LlmReply> {
    // OpenRouter describes its search for the newer format.
    if (req.search?.most) return openaiResponses.chat(t, req);
    const p = provider(t.provider);
    const owner = rawOwner(t);
    const effort = effortWord(t, openai);
    const max = roomFor(t.provider, req);
    try {
      const stream = await client(t).chat.completions.create(
        {
          model: t.model,
          messages: toMessages(req.system, req.turns, owner),
          stream: true,
          stream_options: { include_usage: true },
          ...(p.maxTokensField ? { max_completion_tokens: max } : { max_tokens: max }),
          ...(effort && { reasoning_effort: effort as "high" }),
          // Without this, OpenRouter reads a PDF with a service that costs extra when the model cannot do it itself.
          ...(t.provider === "openrouter" && req.turns.some((turn) => turn.role === "user" && turn.papers?.length) && { plugins: [{ id: "file-parser", pdf: { engine: "cloudflare-ai" } }] }),
          ...(req.tools?.length && {
            tools: req.tools.map((tool) => ({
              type: "function" as const,
              function: { name: tool.name, description: tool.description, parameters: jsonSchema(tool.schema, "input") },
            })),
          }),
          ...(req.json && p.nativeJson && {
            response_format: {
              type: "json_schema" as const,
              json_schema: { name: "answer", strict: true, schema: answerSchema(req.json) },
            },
          }),
        },
        { signal: req.signal },
      );

      let text = "";
      let reasoning = "";
      let refusal = "";
      let finish: string | null = null;
      let model = t.model;
      let usage: OpenAI.CompletionUsage | null = null;
      const calls: { id: string; name: string; args: string }[] = [];
      for await (const chunk of stream) {
        model = chunk.model || model;
        usage = chunk.usage ?? usage;
        const choice = chunk.choices?.[0];
        if (!choice) continue;
        finish = choice.finish_reason ?? finish;
        const delta = choice.delta as typeof choice.delta & { reasoning_content?: string };
        if (delta?.content) {
          text += delta.content;
          req.onText?.(delta.content);
        }
        if (delta?.reasoning_content) reasoning += delta.reasoning_content;
        if (delta?.refusal) refusal += delta.refusal;
        for (const c of delta?.tool_calls ?? []) {
          const at = c.index ?? calls.length;
          const call = (calls[at] ??= { id: "", name: "", args: "" });
          if (c.id) call.id = c.id;
          if (c.function?.name) call.name = c.function.name;
          if (c.function?.arguments) call.args += c.function.arguments;
        }
      }

      const complete = finish !== "length" && finish !== "content_filter";
      const toolCalls = complete
        ? calls.filter((c) => c?.name).map((c, i) => {
            let input: unknown;
            try {
              input = JSON.parse(c.args || "{}");
            } catch {
              input = c.args; // fails the tool's own check, so the model is told to try again
            }
            return { id: c.id || `call_${i}_${Date.now()}`, name: c.name, input };
          })
        : [];
      const raw: Record<string, unknown> = {
        role: "assistant",
        content: text || null,
        ...(toolCalls.length && {
          tool_calls: toolCalls.map((c) => ({
            id: c.id, type: "function", function: { name: c.name, arguments: typeof c.input === "string" ? c.input : JSON.stringify(c.input) },
          })),
        }),
        // DeepSeek, Kimi and GLM need their reasoning back while a tool task is running.
        ...(reasoning && { reasoning_content: reasoning }),
      };
      return {
        text: withoutThinking(text) || refusal,
        toolCalls,
        stop: refusal || finish === "content_filter" ? "refusal" : finish === "length" ? "length" : toolCalls.length ? "tool" : finish ? "end" : "other",
        tokensIn: usage?.prompt_tokens ?? 0,
        tokensOut: usage?.completion_tokens ?? 0,
        model,
        raw: { from: owner, value: raw },
      };
    } catch (e) {
      const error = toLlmError(e, t.apiKey, req.signal);
      // The same models on Azure, or behind another service, say that they need the newer way.
      if (error.kind === "request" && req.tools?.length && /\/responses\b|responses api/i.test(error.detail)) return openaiResponses.chat(t, req);
      throw error;
    }
  },
};

export const openaiResponses: Adapter = {
  ...openai,
  async chat(t, req) {
    try {
      return await askByResponses(client(t), t, req, effortWord(t, openai));
    } catch (e) {
      throw toLlmError(e, t.apiKey, req.signal);
    }
  },
};
