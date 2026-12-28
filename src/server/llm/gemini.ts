import { type Content, FinishReason, GoogleGenAI, type Part, type ThinkingLevel } from "@google/genai";
import { answerSchema, jsonSchema } from "./schema.ts";
import type { ModelInfo } from "../../shared/types.ts";
import { toLlmError } from "./errors.ts";
import { type Adapter, effortWord, type LlmReply, type LlmRequest, rawOwner, roomFor, type Target, type Turn } from "./types.ts";

function client(t: Target): GoogleGenAI {
  return new GoogleGenAI({
    apiKey: t.apiKey ?? "",
    vertexai: t.provider === "vertex",
    httpOptions: { baseUrl: t.baseUrl, timeout: 300_000 },
  });
}

function toContents(turns: Turn[], owner: string): Content[] {
  return turns.map((turn): Content => {
    if (turn.role === "user") {
      return {
        role: "user",
        parts: [...(turn.papers ?? []).map((p): Part => ({ inlineData: { mimeType: "application/pdf", data: p.base64 } })), ...(turn.images ?? []).map((i): Part => ({ inlineData: { mimeType: i.mime, data: i.base64 } })), { text: turn.text }],
      };
    }
    if (turn.role === "tool") {
      return {
        role: "user",
        parts: turn.results.map((r): Part => ({
          functionResponse: { id: r.id, name: r.name, response: r.isError ? { error: r.content } : { output: r.content } },
        })),
      };
    }
    if (turn.raw?.from === owner) return turn.raw.value as Content;
    return {
      role: "model",
      parts: [
        ...(turn.text ? [{ text: turn.text }] : []),
        ...turn.toolCalls.map((c): Part => ({ functionCall: { id: c.id, name: c.name, args: c.input as Record<string, unknown> } })),
      ],
    };
  });
}

export const gemini: Adapter = {
  effortWords: (effort) => (effort === "auto" ? [] : effort === "maximum" ? ["XHIGH", "HIGH"] : [effort.toUpperCase()]),

  async models(t, signal) {
    try {
      const out: ModelInfo[] = [];
      for await (const m of await client(t).models.list({ config: { pageSize: 200, abortSignal: signal } })) {
        if (!m.name || (m.supportedActions && !m.supportedActions.includes("generateContent"))) continue;
        const id = m.name.replace(/^models\//, "");
        out.push({ id, name: m.displayName ?? id });
      }
      return out;
    } catch (e) {
      throw toLlmError(e, t.apiKey, signal);
    }
  },

  async chat(t: Target, req: LlmRequest): Promise<LlmReply> {
    const owner = rawOwner(t);
    const effort = effortWord(t, gemini);
    try {
      const stream = await client(t).models.generateContentStream({
        model: t.model,
        contents: toContents(req.turns, owner),
        config: {
          systemInstruction: req.system,
          maxOutputTokens: roomFor(t.provider, req),
          abortSignal: req.signal,
          ...(effort && { thinkingConfig: { thinkingLevel: effort as ThinkingLevel } }),
          ...(req.tools?.length && {
            tools: [{ functionDeclarations: req.tools.map((tool) => ({ name: tool.name, description: tool.description, parametersJsonSchema: jsonSchema(tool.schema, "input") })) }],
          }),
          ...(req.json && { responseMimeType: "application/json", responseJsonSchema: answerSchema(req.json) }),
        },
      });
      const parts: Part[] = [];
      let text = "";
      let finish: string | undefined;
      let blocked = false;
      let tokensIn = 0;
      let tokensOut = 0;
      let model = t.model;
      for await (const chunk of stream) {
        model = chunk.modelVersion ?? model;
        blocked ||= !!chunk.promptFeedback?.blockReason;
        if (chunk.usageMetadata) {
          tokensIn = chunk.usageMetadata.promptTokenCount ?? tokensIn;
          tokensOut = (chunk.usageMetadata.candidatesTokenCount ?? 0) + (chunk.usageMetadata.thoughtsTokenCount ?? 0);
        }
        const candidate = chunk.candidates?.[0];
        finish = candidate?.finishReason ?? finish;
        for (const part of candidate?.content?.parts ?? []) {
          parts.push(part);
          if (part.text && !part.thought) {
            text += part.text;
            req.onText?.(part.text);
          }
        }
      }
      const toolCalls = parts.flatMap((p, i) =>
        p.functionCall?.name ? [{ id: p.functionCall.id ?? `call_${i}_${Date.now()}`, name: p.functionCall.name, input: p.functionCall.args ?? {} }] : [],
      );
      const refused = blocked || finish === FinishReason.SAFETY || finish === FinishReason.PROHIBITED_CONTENT || finish === FinishReason.BLOCKLIST;
      const cut = finish === FinishReason.MAX_TOKENS;
      return {
        text,
        toolCalls: refused || cut ? [] : toolCalls,
        stop: refused ? "refusal" : cut ? "length" : toolCalls.length ? "tool" : finish === FinishReason.STOP ? "end" : "other",
        tokensIn, tokensOut, model,
        raw: { from: owner, value: { role: "model", parts } satisfies Content },
      };
    } catch (e) {
      throw toLlmError(e, t.apiKey, req.signal);
    }
  },
};
