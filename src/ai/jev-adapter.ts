import "server-only";
import {
  TypeSafeClient,
  type Questions,
  type EntryType,
} from "@typesafe-ai/sdk";
import { z } from "zod";
import { JEV_MODEL, JEV_DEADLINE_MS, jevUsageUnits } from "./jev-config";

const probability = z.number().finite().min(0).max(1);
const usageSchema = z.object({
  input_tokens: z.number().int().nonnegative(),
  output_tokens: z.number().int().nonnegative(),
});
const answerSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("noul"), noul: probability }),
  z.object({
    type: z.literal("choice"),
    choice: z.string(),
    confidence: probability,
    probabilities: z.record(z.string(), probability),
  }),
  z.object({
    type: z.literal("score"),
    score: z.number().finite(),
    confidence: probability,
    legend: z.record(z.string(), z.unknown()),
    probabilities: z.record(z.string(), probability),
  }),
]);
export type JevAnswer = z.infer<typeof answerSchema>;
export interface DecisionMeter {
  reserve(maximumUnits: number): Promise<string>;
  settle(reservationId: string, actualUnits: number | null): Promise<void>;
}
type Request = { model: string; state: EntryType; questions: Questions };
type Transport = (request: Request, signal: AbortSignal) => Promise<unknown>;

/** Caller supplies centralized admission. No unmetered provider entrypoint. */
export class JevAdapter {
  constructor(
    private meter: DecisionMeter,
    private transport: Transport,
  ) {}
  async decide(input: {
    state: EntryType;
    questions: Questions;
    dataClass: "synthetic" | "participant";
    participantDataApproved: boolean;
    signal?: AbortSignal;
  }) {
    if (input.dataClass === "participant" && !input.participantDataApproved)
      throw new Error("TypeSafe data review required");
    input.signal?.throwIfAborted();
    const request = {
      model: JEV_MODEL,
      state: input.state,
      questions: input.questions,
    };
    const bytes = new TextEncoder().encode(JSON.stringify(request)).length;
    const questions = Object.entries(input.questions);
    // Conservative one-token-per-byte bound, below both vendor token limits.
    if (
      bytes > 24000 ||
      !questions.length ||
      questions.length > 32 ||
      questions.some(
        ([, q]) =>
          q.type === "choice" &&
          (Object.keys(q.criteria).length > 255 ||
            !Object.keys(q.criteria).length),
      )
    )
      throw Object.assign(new Error("Jev request exceeds its bound"), {
        name: "JevBoundError",
      });
    const maximumUnits = jevUsageUnits(64000);
    const reservationId = await this.meter.reserve(maximumUnits).catch(() => {
      throw Object.assign(new Error("Jev admission rejected"), {
        name: "JevAdmissionError",
      });
    });
    let actualUnits: number | null = 0;
    const deadline = AbortSignal.timeout(JEV_DEADLINE_MS);
    const signal = input.signal
      ? AbortSignal.any([input.signal, deadline])
      : deadline;
    try {
      signal.throwIfAborted();
      actualUnits = null;
      let abortHandler: (() => void) | undefined;
      const raw = await Promise.race([
        this.transport(request, signal),
        new Promise<never>((_, reject) => {
          abortHandler = () => reject(signal.reason);
          signal.addEventListener("abort", abortHandler, { once: true });
          if (signal.aborted) abortHandler();
        }),
      ]).finally(() => {
        if (abortHandler) signal.removeEventListener("abort", abortHandler);
      });
      // Settle returned usage even if semantic output validation fails.
      const usage = usageSchema.safeParse(
        raw && typeof raw === "object" && "usage" in raw ? raw.usage : null,
      );
      if (usage.success) actualUnits = jevUsageUnits(usage.data.input_tokens);
      signal.throwIfAborted();
      const parsed = z
        .object({
          model: z.literal(JEV_MODEL),
          answers: z.record(z.string(), answerSchema),
          usage: usageSchema,
        })
        .parse(raw);
      if (Object.keys(parsed.answers).length !== questions.length)
        throw Object.assign(new Error("Invalid Jev answers"), {
          name: "JevInvalidDecisionError",
        });
      for (const [id, question] of questions) {
        const answer = parsed.answers[id];
        if (!answer || answer.type !== question.type)
          throw Object.assign(new Error("Invalid Jev answer type"), {
            name: "JevInvalidDecisionError",
          });
        if (answer.type === "choice" && question.type === "choice") {
          const expected = Object.keys(question.criteria).sort();
          const received = Object.keys(answer.probabilities).sort();
          if (
            JSON.stringify(expected) !== JSON.stringify(received) ||
            !Object.hasOwn(question.criteria, answer.choice)
          )
            throw Object.assign(new Error("Invalid Jev candidate"), {
              name: "JevInvalidDecisionError",
            });
          const sum = Object.values(answer.probabilities).reduce(
            (a, b) => a + b,
            0,
          );
          if (
            Math.abs(sum - 1) > 0.01 ||
            Object.values(answer.probabilities).some(
              (p) => p > answer.probabilities[answer.choice] + 0.000001,
            )
          )
            throw Object.assign(new Error("Invalid Jev distribution"), {
              name: "JevInvalidDecisionError",
            });
        }
        if (answer.type === "score" && question.type === "score") {
          const expected = question.criteria.map((_, index) => String(index));
          if (
            JSON.stringify(Object.keys(answer.probabilities).sort()) !==
              JSON.stringify(expected) ||
            JSON.stringify(Object.keys(answer.legend).sort()) !==
              JSON.stringify(expected) ||
            answer.score < 0 ||
            answer.score > expected.length - 1 ||
            Math.abs(
              Object.values(answer.probabilities).reduce(
                (sum, p) => sum + p,
                0,
              ) - 1,
            ) > 0.01
          )
            throw Object.assign(new Error("Invalid Jev score"), {
              name: "JevInvalidDecisionError",
            });
        }
      }
      return parsed;
    } finally {
      await this.meter.settle(reservationId, actualUnits);
    }
  }
}

export function createJevAdapter(apiKey: string, meter: DecisionMeter) {
  const client = new TypeSafeClient({
    apiKey,
    defaultModel: JEV_MODEL,
    timeout: JEV_DEADLINE_MS,
    retry: { maxRetries: 0 },
    logLevel: "off",
  });
  return new JevAdapter(meter, (request, signal) =>
    client.systemOne(request, {
      signal,
      timeout: JEV_DEADLINE_MS,
      retry: { maxRetries: 0 },
    }),
  );
}
