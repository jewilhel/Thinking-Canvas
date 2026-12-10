import { parseArgs } from "node:util";
import { readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import OpenAI from "openai";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import { AI_TOOL_REGISTRY } from "../src/ai/tool-registry";
import type { Database } from "../src/lib/supabase/database.types";
import { EvaluationBatch } from "../src/ai/evaluation-meter";
import {
  milestone11DevelopmentCases,
  milestone11HeldOutCases,
} from "../src/ai/milestone-11-benchmark";
import {
  buildMilestone11Replay,
  replayMilestone11Result,
} from "../src/ai/milestone-11-replay";
import {
  OpenAiPrimaryAiGateway,
  type StreamingResponsesClient,
} from "../src/ai/openai-primary-ai-gateway";
import { createJevAdapter } from "../src/ai/jev-adapter";
import { JevPrimaryGateway } from "../src/ai/jev-primary-gateway";
import {
  parseJevEnvironment,
  JEV_MODEL,
  JEV_PROMPT_VERSION,
  JEV_THRESHOLD_VERSION,
} from "../src/ai/jev-config";
import {
  composeJevTurn,
  jevTurnQuestions,
} from "../src/voice/jev-turn-decision";
import { voiceEndingRequest } from "../src/voice/live-ending-observer";
import {
  voiceBackendUnits,
  voiceBackendReservationUnits,
} from "../src/voice/live-delegation-contract";
import { waitForAiPresentationDelay } from "../src/ai/execution-delay";
import { AI_PROJECTION_MAX_SERIALIZED_BYTES } from "../src/ai/collaborator-contract";
import { ExecutionTrace, phasePercentiles } from "../src/ai/execution-trace";
import {
  milestone11FollowupDevelopmentCases,
  milestone11FollowupHeldOutCases,
  milestone11ConfirmationDevelopmentCases,
  milestone11ConfirmationHeldOutCases,
} from "../src/ai/milestone-11-followup-cases";
const { values } = parseArgs({
  options: {
    arm: { type: "string", default: "A" },
    split: { type: "string", default: "development" },
    offset: { type: "string", default: "0" },
    limit: { type: "string", default: "10" },
    repetitions: { type: "string", default: "1" },
    paid: { type: "boolean", default: false },
    output: { type: "string" },
    freeze: { type: "string" },
    corpus: { type: "string", default: "original" },
  },
});
const arm = z.enum(["A", "B", "C", "D", "D-5.6"]).parse(values.arm);
const split = z.enum(["development", "held-out"]).parse(values.split);
const offset = z.coerce.number().int().min(0).parse(values.offset);
const limit = z.coerce.number().int().min(1).max(10).parse(values.limit);
const repetitions = z.coerce
  .number()
  .int()
  .min(1)
  .max(3)
  .parse(values.repetitions);
const corpusVersion = z
  .enum(["original", "followup-v2", "confirmatory-v3"])
  .parse(values.corpus);
const corpus =
  corpusVersion === "confirmatory-v3"
    ? split === "development"
      ? milestone11ConfirmationDevelopmentCases
      : milestone11ConfirmationHeldOutCases
    : corpusVersion === "followup-v2"
      ? split === "development"
        ? milestone11FollowupDevelopmentCases
        : milestone11FollowupHeldOutCases
      : split === "development"
        ? milestone11DevelopmentCases
        : milestone11HeldOutCases;
const cases = corpus.slice(offset, offset + limit);
if (!cases.length) throw new Error("No selected cases");
const fixtures = cases.map(buildMilestone11Replay);
const model = arm === "C" || arm === "D" ? "gpt-6-luna" : "gpt-5.6-luna";
const sourceHash = createHash("sha256");
for (const path of [
  "scripts/evaluate-milestone-11.mts",
  "src/ai/milestone-11-replay.ts",
  "src/ai/openai-primary-ai-gateway.ts",
  "src/ai/compact-projection.ts",
  "src/ai/jev-primary-gateway.ts",
  "src/voice/jev-turn-decision.ts",
  "src/voice/live-delegation-contract.ts",
  "src/ai/jev-config.ts",
  "src/ai/milestone-11-benchmark.ts",
  "src/ai/milestone-11-followup-cases.ts",
  "src/ai/executable-tool-calls.ts",
  "src/ai/execution-trace.ts",
  "src/ai/review-state.ts",
  "src/ai/new-shape-stage.ts",
  "src/ai/new-connector-stage.ts",
  "src/ai/new-annotation-stage.ts",
  "src/ai/organize-canvas.ts",
  "src/ai/tool-registry.ts",
  "src/ai/deterministic-layout.ts",
  "src/ai/conversation-document.ts",
  "src/ai/document-semantic-edit.ts",
  "src/documents/document-ai-projection.ts",
])
  sourceHash.update(path).update(await readFile(path));
const sourceSha256 = sourceHash.digest("hex");
const corpusSha256 = createHash("sha256")
  .update(JSON.stringify(corpus))
  .digest("hex");
const frozen = values.freeze
  ? JSON.parse(await readFile(values.freeze, "utf8"))
  : null;
if (
  frozen &&
  (frozen.sourceSha256 !== sourceSha256 ||
    frozen.corpusSha256[split] !== corpusSha256 ||
    frozen.corpusVersion !== corpusVersion ||
    !frozen.arms.includes(arm) ||
    frozen.repetitions !== repetitions)
)
  throw new Error("Frozen evaluation source or corpus changed");
if (values.paid && split === "held-out" && !frozen)
  throw new Error("Held-out evaluation requires a frozen configuration");
const manifest = {
  version: 2,
  createdAt: new Date().toISOString(),
  codeRevision: execFileSync("git", ["rev-parse", "HEAD"], {
    encoding: "utf8",
  }).trim(),
  requestPreparation: "live-voice-instructions-and-document-context-v1",
  pricingVersion: "standard-cache-and-long-context-2026-10-01",
  sourceSha256,
  arm,
  split,
  offset,
  limit,
  repetitions,
  model,
  jevModel: JEV_MODEL,
  promptVersion: JEV_PROMPT_VERSION,
  thresholdVersion: JEV_THRESHOLD_VERSION,
  corpusSha256,
  corpusVersion,
  fixtureIds: cases.map((c) => c.id),
  qualification: !!frozen,
  freezeId: frozen?.id ?? null,
  actionReasoningEffort: arm === "A" ? "medium" : "low",
  actionPresentationWaitMs: arm === "A" ? 1200 : 0,
  limits: { batchCents: 100, sharedDailyCents: 2000 },
  limitations: [
    "Local canonical Yjs replay and reload, not hosted persistence or participant render evidence",
    "Undo uses canonical local compensation; hosted transaction ownership/idempotency is checked separately",
    "Generated output uses an authored structural/factual rubric; subjective design quality requires review",
    "No microphone or speech-timing evidence",
  ],
};
if (!values.paid) {
  console.log(
    JSON.stringify({
      manifest,
      providerCalls: 0,
      status: "dry-run",
      validatedCases: fixtures.length,
    }),
  );
  process.exit(0);
}
if (
  !values.output ||
  process.env.THINKING_CANVAS_PAID_EVALUATION_APPROVED !== "true"
)
  throw new Error("Approved paid evaluation and output required");
const url = process.env.NEXT_PUBLIC_SUPABASE_URL,
  serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (
  !url ||
  !serviceKey ||
  new URL(url).hostname !== "ffkwgtxboqievjnizfjg.supabase.co" ||
  process.env.THINKING_CANVAS_EVALUATION_PROJECT_REF !== "ffkwgtxboqievjnizfjg"
)
  throw new Error("Verified shared preview ledger required");
if (
  !process.env.OPENAI_API_KEY ||
  (arm.startsWith("D") && !process.env.TYPESAFE_API_KEY)
)
  throw new Error("Provider credentials unavailable");
const db = createClient<Database>(url, serviceKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const batch = await EvaluationBatch.reserve(db, 100);
const meter = batch.meter("openai");
const openai = new OpenAI({ maxRetries: 0, timeout: 35000 });
const providerUsage: {
  provider: "openai" | "typesafe";
  inputTokens: number;
  outputTokens: number;
  cachedInputTokens?: number;
  cacheWriteInputTokens?: number;
  model?: string;
  serviceTier?: string | null;
}[] = [];
let providerDiagnostics: unknown[] = [];
let providerFailure: {
  kind: "timeout" | "http" | "transport";
  status: number | null;
} | null = null;
let trace: ExecutionTrace | null = null;
const create: NonNullable<StreamingResponsesClient["create"]> = async (
  request,
  options,
) => {
  const max = voiceBackendReservationUnits(
    model,
    new TextEncoder().encode(JSON.stringify(request)).length,
    request.max_output_tokens ?? 4096,
  );
  if (max === null) throw new Error("Unpriced model");
  const id = await meter.reserve(max);
  let units: number | null = null;
  try {
    trace?.mark(arm.startsWith("D") ? "fallback_start" : "decision_start");
    const result = await openai.responses.create(
      { ...request, service_tier: "default" },
      options,
    );
    trace?.mark(arm.startsWith("D") ? "fallback_end" : "decision_end");
    if (result.usage) {
      providerUsage.push({
        provider: "openai",
        inputTokens: result.usage.input_tokens,
        outputTokens: result.usage.output_tokens,
        model: result.model,
        serviceTier: result.service_tier,
        cachedInputTokens: result.usage.input_tokens_details?.cached_tokens,
        cacheWriteInputTokens:
          result.usage.input_tokens_details?.cache_write_tokens,
      });
      units = voiceBackendUnits(
        model,
        result.usage.input_tokens,
        result.usage.output_tokens,
        result.usage.input_tokens_details,
      );
    }
    providerDiagnostics = result.output
      .filter((item) => item.type === "function_call")
      .flatMap((item) => {
        if (item.type !== "function_call") return [];
        try {
          const submitted = JSON.parse(item.arguments);
          return (submitted.toolCalls ?? []).map(
            (call: {
              toolName: string;
              argumentsJson?: string;
              arguments?: unknown;
            }) => {
              const name = call.toolName as keyof typeof AI_TOOL_REGISTRY;
              if (!Object.hasOwn(AI_TOOL_REGISTRY, name))
                return { toolName: "unknown" };
              let args: unknown;
              try {
                args = call.arguments ?? JSON.parse(call.argumentsJson ?? "{}");
              } catch {
                return {
                  toolName: name,
                  invalidArgumentsJson: true,
                  argumentLength: call.argumentsJson?.length ?? 0,
                };
              }
              const parsed =
                AI_TOOL_REGISTRY[name].argumentsSchema.safeParse(args);
              return {
                toolName: name,
                valid: parsed.success,
                issues: parsed.success
                  ? []
                  : parsed.error.issues.map((issue) => ({
                      code: issue.code,
                      path: issue.path,
                    })),
              };
            },
          );
        } catch {
          return [
            {
              invalidSubmission: true,
              responseStatus: result.status,
              incompleteReason: result.incomplete_details?.reason,
              returnedMaxOutputTokens: result.max_output_tokens,
              reasoningTokens:
                result.usage?.output_tokens_details?.reasoning_tokens,
              inputTokens: result.usage?.input_tokens,
              outputTokens: result.usage?.output_tokens,
              argumentLength: item.arguments.length,
            },
          ];
        }
      });
    return result;
  } catch (error) {
    const status =
      error &&
      typeof error === "object" &&
      "status" in error &&
      typeof error.status === "number"
        ? error.status
        : null;
    providerFailure = {
      kind:
        error instanceof OpenAI.APIConnectionTimeoutError
          ? "timeout"
          : status !== null
            ? "http"
            : "transport",
      status,
    };
    throw error;
  } finally {
    await meter.settle(id, units);
  }
};
const client: StreamingResponsesClient = {
  create,
  stream() {
    throw new Error("Non-streaming evaluation only");
  },
};
const jev = arm.startsWith("D")
  ? createJevAdapter(process.env.TYPESAFE_API_KEY!, batch.meter("typesafe"))
  : null;
// Synthetic-only closed choices and probabilities; never retain input or provider text.
let jevDiagnostics: Record<string, unknown> | null = null;
if (jev) {
  const decide = jev.decide.bind(jev);
  jev.decide = async (input) => {
    trace?.mark("decision_start");
    const result = await decide(input);
    trace?.mark("decision_end");
    providerUsage.push({
      provider: "typesafe",
      inputTokens: result.usage.input_tokens,
      outputTokens: result.usage.output_tokens,
    });
    jevDiagnostics = Object.fromEntries(
      Object.entries(result.answers).map(([key, answer]) => [
        key,
        answer.type === "noul"
          ? { probability: answer.noul }
          : answer.type === "choice"
            ? {
                choice: answer.choice,
                confidence: answer.confidence,
                selectedProbability: answer.probabilities[answer.choice],
              }
            : { score: answer.score, confidence: answer.confidence },
      ]),
    );
    return result;
  };
}
const rows: unknown[] = [];
try {
  for (let repetition = 0; repetition < repetitions; repetition++) {
    for (const [index, testCase] of cases.entries()) {
      const fixture = fixtures[index];
      const started = performance.now();
      trace = new ExecutionTrace();
      trace.mark("admission");
      trace.mark("projection");
      let fallback = false;
      providerDiagnostics = [];
      providerFailure = null;
      jevDiagnostics = null;
      try {
        if (testCase.category === "ending") {
          let decision = null;
          if (jev) {
            const result = await jev
              .decide({
                state: JSON.parse(fixture.endingContext),
                questions: jevTurnQuestions,
                dataClass: "synthetic",
                participantDataApproved: false,
              })
              .catch(() => null);
            if (result) decision = composeJevTurn(result.answers);
          }
          if (!decision) {
            fallback = !!jev;
            const response = await create(
              voiceEndingRequest(model, fixture.endingContext),
              {},
            );
            decision = z
              .object({ end: z.boolean(), canvasAction: z.boolean() })
              .parse(JSON.parse(response.output_text));
          }
          const expectedEnd = testCase.expected === "end";
          rows.push({
            caseId: testCase.id,
            repetition,
            category: testCase.category,
            passed:
              decision.end === expectedEnd &&
              decision.canvasAction ===
                (testCase.expectedCanvasAction ?? false),
            decision,
            jevDiagnostics,
            fallback,
            latencyMs: performance.now() - started,
            trace: trace.export({ arm, outcome: "completed" }),
          });
        } else {
          if (
            arm === "A" &&
            new TextEncoder().encode(JSON.stringify(fixture.projection))
              .length > AI_PROJECTION_MAX_SERIALIZED_BYTES
          )
            throw new Error(
              "Baseline full projection exceeds runtime byte cap",
            );
          const gateway = new OpenAiPrimaryAiGateway({
            model,
            compactProjection: arm !== "A",
            reasoningEffort: arm === "A" ? undefined : "low",
            client,
            maxOutputTokens: 4096,
          });
          const wrappedFallback = {
            request: async (input: Parameters<typeof gateway.request>[0]) => {
              fallback = !!jev;
              return gateway.request(input);
            },
          };
          const selected = jev
            ? new JevPrimaryGateway(
                wrappedFallback,
                jev,
                parseJevEnvironment({
                  THINKING_CANVAS_JEV_ENABLED: "true",
                  THINKING_CANVAS_JEV_DATA_APPROVED: "true",
                  THINKING_CANVAS_JEV_NAVIGATION: "true",
                  THINKING_CANVAS_JEV_STYLING: "true",
                  THINKING_CANVAS_JEV_ORGANIZATION: "true",
                  THINKING_CANVAS_JEV_UNDO: "true",
                  THINKING_CANVAS_JEV_TRANSCRIPT: "true",
                  THINKING_CANVAS_JEV_CLARIFICATION:
                    corpusVersion === "confirmatory-v3" ? "true" : "false",
                }),
                undefined,
                fixture.voiceContext,
              )
            : gateway;
          const result = await selected.request(fixture);
          await waitForAiPresentationDelay(arm === "A" ? 1200 : 0);
          const replay = await replayMilestone11Result(
            testCase,
            fixture,
            result,
            (phase) => trace?.mark(phase),
          );
          const unmeasured =
            !testCase.outcome?.clarificationRequired &&
            (testCase.expected === "fallback-or-clarify" ||
              testCase.category === "negative" ||
              replay.reason.includes("unmeasured"));
          rows.push({
            caseId: testCase.id,
            repetition,
            category: testCase.category,
            passed: !replay.valid ? false : unmeasured ? null : true,
            fastPathDeclinedAsExpected:
              testCase.expected === "fallback-or-clarify" && jev
                ? fallback
                : null,
            replay,
            jevDiagnostics,
            fallback,
            toolNames:
              result.status === "completed"
                ? result.toolCalls.map((c) => c.toolName)
                : [],
            latencyMs: performance.now() - started,
            trace: trace.export({
              arm,
              outcome: replay.valid ? "completed" : "failed",
            }),
          });
        }
      } catch (error: unknown) {
        rows.push({
          caseId: testCase.id,
          repetition,
          category: testCase.category,
          passed: false,
          jevDiagnostics,
          error:
            error instanceof Error &&
            error.message === "Evaluation attempt admission unavailable"
              ? "evaluation-admission-unavailable"
              : error instanceof Error && error.name === "AiProviderOutputError"
                ? "invalid-provider-output"
                : "attempt-failed",
          providerDiagnostics,
          providerFailure,
          fallback,
          latencyMs: performance.now() - started,
          trace: trace.export({ arm, outcome: "failed" }),
        });
      }
    }
  }
} finally {
  let settlement = "settled";
  try {
    await batch.finish();
  } catch {
    settlement = "reconciliation-required";
  }
  const typed = rows as { passed: boolean | null; latencyMs: number }[];
  await writeFile(
    values.output,
    JSON.stringify(
      {
        manifest,
        batchId: batch.id,
        settlement,
        accounting: batch.summary(),
        providerUsage,
        rows,
        summary: {
          attempted: rows.length,
          distinctCases: cases.length,
          passed: typed.filter((r) => r.passed === true).length,
          failed: typed.filter((r) => r.passed === false).length,
          unmeasured: typed.filter((r) => r.passed === null).length,
          latency: phasePercentiles(typed.map((r) => r.latencyMs)),
          successfulLatency: phasePercentiles(
            typed.filter((r) => r.passed === true).map((r) => r.latencyMs),
          ),
        },
      },
      null,
      2,
    ),
  );
}
