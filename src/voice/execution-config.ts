import { z } from "zod";
const flag = z
  .enum(["true", "false"])
  .default("false")
  .transform((value) => value === "true");
export function parseVoiceExecutionEnvironment(
  environment: Record<string, string | undefined>,
) {
  return z
    .object({
      THINKING_CANVAS_VOICE_CLASSIFICATION_LANE: flag,
      THINKING_CANVAS_AI_OPTIMIZED_EXECUTION: flag,
    })
    .parse(environment);
}
