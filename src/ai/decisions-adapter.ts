import "server-only";
import type { Questions, EntryType } from "./decision-contract";
import { z } from "zod";
import {
  DECISIONS_MODEL,
  DECISIONS_DEADLINE_MS,
  decisionsUsageUnits,
} from "./decisions-config";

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
export type DecisionAnswer = z.infer<typeof answerSchema>;
export interface DecisionMeter {
  reserve(maximumUnits: number): Promise<string>;
  settle(reservationId: string, actualUnits: number | null): Promise<void>;
}
type Request = { model: string; state: EntryType; questions: Questions };
type Transport = (request: Request, signal: AbortSignal) => Promise<unknown>;

/** Caller supplies centralized admission. No unmetered provider entrypoint. */
export class DecisionsAdapter {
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
      throw new Error("OpenAI participant data approval required");
    input.signal?.throwIfAborted();
    const request = {
      model: DECISIONS_MODEL,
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
      throw Object.assign(new Error("Decisions request exceeds its bound"), {
        name: "DecisionsBoundError",
      });
    const maximumUnits = decisionsUsageUnits(64000);
    const reservationId = await this.meter.reserve(maximumUnits).catch(() => {
      throw Object.assign(new Error("Decisions admission rejected"), {
        name: "DecisionsAdmissionError",
      });
    });
    let actualUnits: number | null = 0;
    const deadline = AbortSignal.timeout(DECISIONS_DEADLINE_MS);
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
      if (usage.success)
        actualUnits = decisionsUsageUnits(usage.data.input_tokens);
      signal.throwIfAborted();
      const parsed = z
        .object({
          model: z.literal(DECISIONS_MODEL),
          answers: z.record(z.string(), answerSchema),
          usage: usageSchema,
        })
        .parse(raw);
      if (Object.keys(parsed.answers).length !== questions.length)
        throw Object.assign(new Error("Invalid Decisions answers"), {
          name: "DecisionsInvalidDecisionError",
        });
      for (const [id, question] of questions) {
        const answer = parsed.answers[id];
        if (!answer || answer.type !== question.type)
          throw Object.assign(new Error("Invalid Decisions answer type"), {
            name: "DecisionsInvalidDecisionError",
          });
        if (answer.type === "choice" && question.type === "choice") {
          const expected = Object.keys(question.criteria).sort();
          const received = Object.keys(answer.probabilities).sort();
          if (
            JSON.stringify(expected) !== JSON.stringify(received) ||
            !Object.hasOwn(question.criteria, answer.choice)
          )
            throw Object.assign(new Error("Invalid Decisions candidate"), {
              name: "DecisionsInvalidDecisionError",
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
            throw Object.assign(new Error("Invalid Decisions distribution"), {
              name: "DecisionsInvalidDecisionError",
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
              answer.score -
                Object.entries(answer.probabilities).reduce(
                  (sum, [level, p]) => sum + Number(level) * p,
                  0,
                ),
            ) > 0.000001 ||
            Math.abs(
              Object.values(answer.probabilities).reduce(
                (sum, p) => sum + p,
                0,
              ) - 1,
            ) > 0.01
          )
            throw Object.assign(new Error("Invalid Decisions score"), {
              name: "DecisionsInvalidDecisionError",
            });
        }
      }
      return parsed;
    } finally {
      await this.meter.settle(reservationId, actualUnits);
    }
  }
}

const text = (value: unknown) =>
  typeof value === "string" ? value : JSON.stringify(value);
/** Translate application questions without introducing a prompt-and-parse generation step. */
export function decisionRequest(request: Request) {
  return {
    model: DECISIONS_MODEL,
    input: JSON.stringify(request.state),
    questions: Object.entries(request.questions).map(([name, q]) => {
      const instructions = text(q.instructions);
      if (q.type === "noul")
        return {
          type: "predicate",
          name,
          instructions: `${instructions}\nUse these positive/negative criteria: ${text(q.criteria)}`,
        };
      if (q.type === "choice")
        return {
          type: "choice",
          name,
          instructions,
          choices: Object.entries(q.criteria).map(([value, description]) => ({
            value,
            description: text(description),
          })),
        };
      return {
        type: "score",
        name,
        instructions,
        levels: q.criteria.map((description, index) => ({
          label: String(index),
          description: text(description),
        })),
      };
    }),
  };
}
const wireProbability = z.object({
  value: z.union([z.string(), z.boolean(), z.number().int()]),
  probability,
});
const wireAnswer = z.object({
  name: z.string(),
  type: z.enum(["predicate", "choice", "score", "refusal"]),
  probability: probability.optional(),
  choice: z.union([z.string(), z.boolean()]).optional(),
  score: z.number().finite().optional(),
  confidence: probability.optional(),
  probabilities: z
    .array(wireProbability.extend({ label: z.string().optional() }))
    .optional(),
});
export function normalizeDecisionResponse(raw: unknown) {
  const parsed = z
    .object({
      model: z.string(),
      answers: z.array(wireAnswer),
      usage: usageSchema,
    })
    .parse(raw);
  const seen = new Set<string>();
  const answers: Record<string, unknown> = Object.create(null);
  for (const answer of parsed.answers) {
    if (seen.has(answer.name)) throw new Error("Duplicate Decisions answer");
    seen.add(answer.name);
    const values = answer.probabilities ?? [];
    if (
      new Set(values.map((p) => `${typeof p.value}:${p.value}`)).size !==
      values.length
    )
      throw new Error("Duplicate Decisions probability");
    answers[answer.name] =
      answer.type === "predicate"
        ? { type: "noul", noul: answer.probability }
        : answer.type === "choice"
          ? {
              type: "choice",
              choice: answer.choice,
              confidence: answer.confidence,
              probabilities: Object.fromEntries(
                values.map((p) => [p.value, p.probability]),
              ),
            }
          : answer.type === "score"
            ? {
                type: "score",
                score: answer.score,
                confidence: answer.confidence,
                probabilities: Object.fromEntries(
                  values.map((p) => [p.value, p.probability]),
                ),
                legend: Object.fromEntries(
                  values.map((p) => [p.value, p.label]),
                ),
              }
            : { type: "refusal" };
  }
  return { model: parsed.model, answers, usage: parsed.usage };
}
export function createDecisionsAdapter(apiKey: string, meter: DecisionMeter) {
  return new DecisionsAdapter(meter, async (request, signal) => {
    const body = JSON.stringify(decisionRequest(request));
    if (new TextEncoder().encode(body).length > 48000)
      throw new Error("Decisions wire request exceeds bound");
    const response = await fetch("https://api.openai.com/v1/decisions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body,
      signal,
    });
    if (!response.ok)
      throw Object.assign(new Error("OpenAI Decisions unavailable"), {
        status: response.status,
      });
    const raw = await response.json();
    try {
      return normalizeDecisionResponse(raw);
    } catch {
      // Preserve valid returned usage even for refusals or malformed answer sets.
      return { ...raw, answers: { invalid: { type: "invalid" } } };
    }
  });
}
