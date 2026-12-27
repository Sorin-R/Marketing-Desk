import { z } from "zod";

/** JSON Schema for a tool or an answer. Some providers reject the "$schema" line, so it is removed. */
export function jsonSchema(schema: z.ZodType, io: "input" | "output" = "output"): Record<string, unknown> {
  const { $schema: _, ...rest } = z.toJSONSchema(schema, { io }) as Record<string, unknown>;
  return rest;
}

const LIMITS = new Set(["minLength", "maxLength", "pattern", "format", "minItems", "maxItems", "uniqueItems", "minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "multipleOf"]);

/**
 * The shape sent as a provider's own "structured output" setting. Several providers refuse size limits there,
 * so they are left out. The app checks the full schema on every answer.
 */
export function answerSchema(schema: z.ZodType): Record<string, unknown> {
  const walk = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(walk);
    if (!node || typeof node !== "object") return node;
    return Object.fromEntries(
      Object.entries(node).flatMap(([key, value]) => {
        if (LIMITS.has(key)) return [];
        // Names under "properties" are the app's own field names, not schema words.
        if (key === "properties") return [[key, Object.fromEntries(Object.entries(value as object).map(([k, v]) => [k, walk(v)]))]];
        return [[key, walk(value)]];
      }),
    );
  };
  return walk(jsonSchema(schema)) as Record<string, unknown>;
}
