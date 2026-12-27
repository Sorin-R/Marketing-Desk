import Anthropic from "@anthropic-ai/sdk";
import { answerSchema, jsonSchema } from "./schema.ts";
import type { Effort, ModelInfo } from "../../shared/types.ts";
import { toLlmError } from "./errors.ts";
import { type Adapter, effortWord, type LlmReply, type LlmRequest, rawOwner, roomFor, type Target, type Turn } from "./types.ts";

type Beta = Anthropic.Beta.BetaMessageParam;

const WORDS: Record<Exclude<Effort, "auto">, string> = { low: "low", medium: "medium", high: "high", maximum: "max" };

/** US dollars per million tokens, from the public price list of 10 December 2026. */
const PRICES: Record<string, [number, number]> = {
  "claude-fable-5-2": [8, 40], "claude-fable-5-1": [10, 50], "claude-fable-5": [10, 50],
  "claude-opus-5-6": [4, 20], "claude-opus-5-5": [4, 20], "claude-opus-5": [5, 25],
  "claude-opus-4-8": [5, 25], "claude-opus-4-7": [5, 25], "claude-opus-4-6": [5, 25],
  "claude-sonnet-5-6": [2, 10], "claude-sonnet-5-5": [2, 10], "claude-sonnet-5": [2, 10], "claude-sonnet-4-6": [3, 15],
  "claude-haiku-5-5": [0.1, 0.5], "claude-haiku-4-5": [1, 5],
};

/** These models may decline a harmless request by mistake. Anthropic can then retry it on another Claude model. */
const HAS_FALLBACK = /^claude-(fable-5-[12]|opus-5(-[56])?|sonnet-5-[56])$/;
const OFFICIAL = "https://api.anthropic.com";
/** They think before they answer only when they are asked to. Newer models do it by themselves, and older ones do not know this word. */
const THINKS_WHEN_ASKED = /^claude-(opus-4-[678]|sonnet-4-6)$/;

function client(t: Target): Anthropic {
  return new Anthropic({ apiKey: t.apiKey ?? "", authToken: null, baseURL: t.baseUrl, timeout: 300_000 });
}

function toMessages(turns: Turn[], owner: string): Beta[] {
  return turns.map((turn): Beta => {
    if (turn.role === "user") {
      return {
        role: "user",
        content: [
          ...(turn.images ?? []).map((i) => ({
            type: "image" as const,
            source: { type: "base64" as const, media_type: i.mime as "image/png", data: i.base64 },
          })),
          { type: "text" as const, text: turn.text },
        ],
      };
    }
    if (turn.role === "tool") {
      return {
        role: "user",
        content: turn.results.map((r) => ({
          type: "tool_result" as const, tool_use_id: r.id, content: r.content, is_error: r.isError ?? false,
        })),
      };
    }
    if (turn.raw?.from === owner) return { role: "assistant", content: turn.raw.value as Anthropic.Beta.BetaContentBlockParam[] };
    return {
      role: "assistant",
      content: [
        ...(turn.text ? [{ type: "text" as const, text: turn.text }] : []),
        ...turn.toolCalls.map((c) => ({ type: "tool_use" as const, id: c.id, name: c.name, input: c.input })),
      ],
    };
  });
}

/** After a switch to the fallback model, reasoning and tool calls from before the switch must not be used. */
function usable(content: Anthropic.Beta.BetaContentBlock[]): Anthropic.Beta.BetaContentBlock[] {
  const at = content.findLastIndex((b) => b.type === "fallback");
  return at < 0 ? content : content.filter((b, i) => i >= at || b.type === "text");
}

const STOPS: Record<string, LlmReply["stop"]> = {
  end_turn: "end", stop_sequence: "end", tool_use: "tool", max_tokens: "length", refusal: "refusal",
};

export const anthropic: Adapter = {
  effortWords: (effort) => (effort === "auto" ? [] : effort === "maximum" ? ["max", "high"] : [WORDS[effort]]),

  async models(t, signal) {
    try {
      const out: ModelInfo[] = [];
      for await (const m of client(t).models.list({ limit: 100 }, { signal })) {
        const e = m.capabilities?.effort;
        const efforts: Effort[] = ["auto"];
        if (e?.supported) {
          for (const level of ["low", "medium", "high"] as const) if (e[level]?.supported) efforts.push(level);
          if (e.max?.supported) efforts.push("maximum");
        }
        const price = PRICES[m.id];
        out.push({ id: m.id, name: m.display_name, efforts: m.capabilities ? efforts : undefined, priceIn: price?.[0], priceOut: price?.[1] });
      }
      return out;
    } catch (e) {
      throw toLlmError(e, t.apiKey, signal);
    }
  },

  async chat(t: Target, req: LlmRequest): Promise<LlmReply> {
    const owner = rawOwner(t);
    const official = t.baseUrl === OFFICIAL;
    const fallback = official && HAS_FALLBACK.test(t.model);
    const effort = effortWord(t, anthropic);
    try {
      const stream = client(t).beta.messages.stream(
        {
          model: t.model,
          max_tokens: roomFor(t.provider, req),
          system: req.system,
          messages: toMessages(req.turns, owner),
          cache_control: { type: "ephemeral" },
          ...(official && THINKS_WHEN_ASKED.test(t.model) && { thinking: { type: "adaptive" as const } }),
          ...(req.tools?.length && {
            tools: req.tools.map((tool) => ({
              name: tool.name,
              description: tool.description,
              input_schema: jsonSchema(tool.schema, "input") as Anthropic.Beta.BetaTool.InputSchema,
              ...(official && { eager_input_streaming: true }),
            })),
          }),
          ...((effort || req.json) && {
            output_config: {
              ...(effort && { effort: effort as "high" }),
              ...(req.json && { format: { type: "json_schema" as const, schema: answerSchema(req.json) } }),
            },
          }),
          ...(fallback && { fallbacks: "default" as const, betas: ["server-side-fallback-2026-07-01"] }),
        },
        { signal: req.signal },
      );
      if (req.onText) stream.on("text", (delta) => req.onText?.(delta));
      const message = await stream.finalMessage();
      const content = usable(message.content);
      const stop = STOPS[message.stop_reason ?? ""] ?? "other";
      const u = message.usage;
      return {
        text: content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join(""),
        toolCalls: stop === "tool" ? content.flatMap((b) => (b.type === "tool_use" ? [{ id: b.id, name: b.name, input: b.input }] : [])) : [],
        stop,
        tokensIn: u.input_tokens + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0),
        tokensOut: u.output_tokens,
        model: message.model,
        raw: { from: owner, value: content },
      };
    } catch (e) {
      throw toLlmError(e, t.apiKey, req.signal);
    }
  },
};
