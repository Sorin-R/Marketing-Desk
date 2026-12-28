import Anthropic from "@anthropic-ai/sdk";
import { answerSchema, jsonSchema } from "./schema.ts";
import type { Effort, ModelInfo } from "../../shared/types.ts";
import { LlmError, toLlmError } from "./errors.ts";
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
          ...(turn.papers ?? []).map((p) => ({ type: "document" as const, title: p.name, source: { type: "base64" as const, media_type: "application/pdf" as const, data: p.base64 } })),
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

/** The search can take many rounds. After this many the app does not ask it to go on. */
const ROUNDS = 5;
/** What the model wrote after it had seen the last results. Before that it only says what it will look for. */
const afterSearch = (content: Anthropic.Beta.BetaContentBlock[]) => content.slice(content.findLastIndex((b) => b.type === "web_search_tool_result") + 1);
const seen = (content: Anthropic.Beta.BetaContentBlock[]) => [...new Set(content.flatMap((b) => (b.type === "web_search_tool_result" && Array.isArray(b.content) ? b.content.map((r) => r.url) : [])))];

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
    const search = req.search?.most ? req.search : undefined;
    // Anthropic does not know every country. Without it the search still works.
    const ask = async (country: string | undefined, before: Anthropic.Beta.BetaMessage[]) => {
      const stream = client(t).beta.messages.stream(
        {
          model: t.model,
          max_tokens: roomFor(t.provider, req),
          system: req.system,
          messages: [...toMessages(req.turns, owner), ...before.map((m) => ({ role: "assistant" as const, content: m.content as Anthropic.Beta.BetaContentBlockParam[] }))],
          cache_control: { type: "ephemeral" },
          ...(official && THINKS_WHEN_ASKED.test(t.model) && { thinking: { type: "adaptive" as const } }),
          ...((req.tools?.length || search) && {
            tools: [
              ...(req.tools ?? []).map((tool) => ({
                name: tool.name,
                description: tool.description,
                input_schema: jsonSchema(tool.schema, "input") as Anthropic.Beta.BetaTool.InputSchema,
                ...(official && { eager_input_streaming: true }),
              })),
              ...(search ? [{
                type: "web_search_20250305" as const, name: "web_search" as const, max_uses: search.most,
                ...((country || search.timezone) && { user_location: { type: "approximate" as const, ...(country && { country }), ...(search.timezone && { timezone: search.timezone }) } }),
              }] : []),
            ],
          }),
          // An answer after a search quotes its sources, and that does not go together with a fixed format.
          ...((effort || (req.json && !search)) && {
            output_config: {
              ...(effort && { effort: effort as "high" }),
              ...(req.json && !search && { format: { type: "json_schema" as const, schema: answerSchema(req.json) } }),
            },
          }),
          ...(fallback && { fallbacks: "default" as const, betas: ["server-side-fallback-2026-07-01"] }),
        },
        { signal: req.signal },
      );
      if (req.onText) stream.on("text", (delta) => req.onText?.(delta));
      return stream.finalMessage();
    };
    try {
      const all: Anthropic.Beta.BetaMessage[] = [];
      let country = search?.country;
      do {
        try {
          all.push(await ask(country, all));
        } catch (e) {
          if (!country || all.length || toLlmError(e, t.apiKey, req.signal).kind !== "request") throw e;
          country = undefined;
          all.push(await ask(country, all));
        }
      } while (all.at(-1)!.stop_reason === "pause_turn" && all.length < ROUNDS);
      const message = all.at(-1)!;
      if (message.stop_reason === "pause_turn") throw new LlmError("timeout", "The search was paused too often.");
      const content = usable(all.flatMap((m) => m.content));
      const stop = STOPS[message.stop_reason ?? ""] ?? "other";
      const sum = (of: (u: Anthropic.Beta.BetaUsage) => number | null | undefined) => all.reduce((n, m) => n + (of(m.usage) ?? 0), 0);
      return {
        text: (search ? afterSearch(content) : content).flatMap((b) => (b.type === "text" ? [b.text] : [])).join(""),
        toolCalls: stop === "tool" ? content.flatMap((b) => (b.type === "tool_use" ? [{ id: b.id, name: b.name, input: b.input }] : [])) : [],
        stop,
        tokensIn: sum((u) => u.input_tokens) + sum((u) => u.cache_creation_input_tokens) + sum((u) => u.cache_read_input_tokens),
        tokensOut: sum((u) => u.output_tokens),
        model: message.model,
        raw: { from: owner, value: content },
        ...(search && { searches: sum((u) => u.server_tool_use?.web_search_requests), sources: seen(content) }),
      };
    } catch (e) {
      throw toLlmError(e, t.apiKey, req.signal);
    }
  },
};
