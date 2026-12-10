import { z } from "zod";

export const executionPhaseSchema = z.enum([
  "utterance_end",
  "transcript_arrival",
  "buffer_complete",
  "admission",
  "run_owner_verified",
  "access_verified",
  "context_loaded",
  "state_reconstructed",
  "budget_reserved",
  "projection",
  "decision_start",
  "decision_end",
  "fallback_start",
  "fallback_end",
  "validation",
  "mutation",
  "persistence_ack",
  "replay_reload",
  "render_ack",
  "report_eligible",
  "report_delivered",
  "farewell_end",
  "teardown",
]);
export type ExecutionPhase = z.infer<typeof executionPhaseSchema>;
export const experimentArmSchema = z.enum([
  "A",
  "B",
  "C",
  "D",
  "D-5.6",
  "OpenAI-Decisions",
  "OpenAI-Decisions-Native",
]);

/** Only closed metadata fields leave this volatile trace; content is never accepted. */
export class ExecutionTrace {
  private events: { phase: ExecutionPhase; elapsedMs: number }[] = [];
  private started: number;
  constructor(private clock = () => performance.now()) {
    this.started = clock();
  }
  mark(phase: ExecutionPhase) {
    executionPhaseSchema.parse(phase);
    const elapsedMs = this.clock() - this.started;
    if (!Number.isFinite(elapsedMs) || elapsedMs < 0)
      throw new Error("Invalid trace clock");
    if (this.events.length < 64) this.events.push({ phase, elapsedMs });
  }
  export(metadata: unknown) {
    const safe = z
      .strictObject({
        sessionId: z.uuid().optional(),
        taskId: z.uuid().optional(),
        runId: z.uuid().optional(),
        arm: experimentArmSchema,
        outcome: z.enum(["completed", "failed", "cancelled", "fallback"]),
        candidateCount: z.number().int().nonnegative().max(10000).optional(),
        inputTokens: z.number().int().nonnegative().optional(),
        outputTokens: z.number().int().nonnegative().optional(),
      })
      .parse(metadata);
    return {
      version: 1 as const,
      ...safe,
      events: this.events.map((event) => ({ ...event })),
    };
  }
}

export function phasePercentiles(values: number[]) {
  if (!values.length) return { count: 0, p50: null, p95: null };
  if (values.some((value) => !Number.isFinite(value) || value < 0))
    throw new Error("Invalid phase duration");
  const sorted = [...values].sort((a, b) => a - b);
  return {
    count: sorted.length,
    p50: sorted[Math.ceil(sorted.length * 0.5) - 1],
    p95: sorted[Math.ceil(sorted.length * 0.95) - 1],
  };
}
