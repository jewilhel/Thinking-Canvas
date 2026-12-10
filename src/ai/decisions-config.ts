import "server-only";
import { z } from "zod";

const flag = z
  .enum(["true", "false"])
  .default("false")
  .transform((value) => value === "true");
export function parseDecisionsEnvironment(
  environment: Record<string, string | undefined>,
) {
  return z
    .object({
      OPENAI_API_KEY: z.string().min(1).optional(),
      THINKING_CANVAS_DECISIONS_ENABLED: flag,
      THINKING_CANVAS_DECISIONS_SHADOW: flag,
      THINKING_CANVAS_DECISIONS_ENDING: flag,
      THINKING_CANVAS_DECISIONS_NAVIGATION: flag,
      THINKING_CANVAS_DECISIONS_STYLING: flag,
      THINKING_CANVAS_DECISIONS_ORGANIZATION: flag,
      THINKING_CANVAS_DECISIONS_UNDO: flag,
      THINKING_CANVAS_DECISIONS_TRANSCRIPT: flag,
      THINKING_CANVAS_DECISIONS_CLARIFICATION: flag,
      THINKING_CANVAS_DECISIONS_PERFORMANCE_TRIAL: flag,
      // No implicit authorization from enabling an experiment flag.
      THINKING_CANVAS_DECISIONS_DATA_APPROVED: flag,
    })
    .parse(environment);
}
export const DECISIONS_MODEL = "gpt-6-luna";
export const DECISIONS_PROMPT_VERSION = "decisions-1";
export const DECISIONS_THRESHOLD_VERSION = "decisions-provisional-1";
export const DECISIONS_PERFORMANCE_THRESHOLD_VERSION =
  "decisions-performance-unqualified-1";
export const DECISIONS_DEADLINE_MS = 1000;
// 12,000 units per cent; $0.10/M input tokens; output is free.
export function decisionsUsageUnits(inputTokens: number) {
  if (!Number.isSafeInteger(inputTokens) || inputTokens < 0)
    throw new Error("Invalid Decisions usage");
  return Math.ceil((inputTokens * 10 * 12000) / 1_000_000);
}
