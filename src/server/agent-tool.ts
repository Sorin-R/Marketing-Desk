import type { z } from "zod";
import type { ShownCards } from "../shared/types.ts";
import type { Ctx } from "./context.ts";
import type { ToolSpec } from "./llm/types.ts";

export interface AgentTool<T extends z.ZodType = z.ZodType> extends ToolSpec {
  schema: T;
  label(input: z.infer<T>): string;
  run(input: z.infer<T>, ctx: Ctx, signal: AbortSignal): Promise<{ content: unknown } & ShownCards>;
}
export const tool = <T extends z.ZodType>(t: AgentTool<T>) => t as unknown as AgentTool;
