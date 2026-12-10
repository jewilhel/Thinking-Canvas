import "server-only";
import { z } from "zod";

const flag = z
  .enum(["true", "false"])
  .default("false")
  .transform((value) => value === "true");
export function parseJevEnvironment(
  environment: Record<string, string | undefined>,
) {
  return z
    .object({
      TYPESAFE_API_KEY: z.string().min(1).optional(),
      THINKING_CANVAS_JEV_ENABLED: flag,
      THINKING_CANVAS_JEV_SHADOW: flag,
      THINKING_CANVAS_JEV_ENDING: flag,
      THINKING_CANVAS_JEV_NAVIGATION: flag,
      THINKING_CANVAS_JEV_STYLING: flag,
      THINKING_CANVAS_JEV_ORGANIZATION: flag,
      THINKING_CANVAS_JEV_UNDO: flag,
      THINKING_CANVAS_JEV_TRANSCRIPT: flag,
      THINKING_CANVAS_JEV_CLARIFICATION: flag,
      THINKING_CANVAS_JEV_PERFORMANCE_TRIAL: flag,
      // No implicit authorization from enabling an experiment flag.
      THINKING_CANVAS_JEV_DATA_APPROVED: flag,
    })
    .parse(environment);
}
export const JEV_MODEL = "jev-1.13.0";
export const JEV_PROMPT_VERSION = "m11-18";
export const JEV_THRESHOLD_VERSION = "m11-development-1";
export const JEV_PERFORMANCE_THRESHOLD_VERSION = "m11-performance-preview-1";
export const JEV_DEADLINE_MS = 1000;
// 12,000 units per cent; $0.042/M input tokens; output is free.
export function jevUsageUnits(inputTokens: number) {
  if (!Number.isSafeInteger(inputTokens) || inputTokens < 0)
    throw new Error("Invalid Jev usage");
  return Math.ceil((inputTokens * 4.2 * 12000) / 1_000_000);
}
