import { parseArgs } from "node:util";
import { readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "../src/lib/supabase/database.types";
import { EvaluationBatch } from "../src/ai/evaluation-meter";
import { createJevAdapter, type JevAnswer } from "../src/ai/jev-adapter";
import { JevPrimaryGateway } from "../src/ai/jev-primary-gateway";
import { parseJevEnvironment, JEV_PROMPT_VERSION } from "../src/ai/jev-config";
import { buildMilestone11Replay } from "../src/ai/milestone-11-replay";
import { milestone11DevelopmentCases } from "../src/ai/milestone-11-benchmark";
const { values } = parseArgs({
  options: {
    paid: { type: "boolean" },
    output: { type: "string" },
    "performance-trial": { type: "boolean" },
  },
});
if (
  !values.paid ||
  !values.output ||
  process.env.THINKING_CANVAS_PAID_EVALUATION_APPROVED !== "true" ||
  process.env.THINKING_CANVAS_EVALUATION_PROJECT_REF !==
    "ffkwgtxboqievjnizfjg" ||
  process.env.NEXT_PUBLIC_SUPABASE_URL !==
    "https://ffkwgtxboqievjnizfjg.supabase.co" ||
  !process.env.SUPABASE_SERVICE_ROLE_KEY ||
  !process.env.TYPESAFE_API_KEY
)
  throw new Error(
    "Approved synthetic diagnostic, verified ledger and output required",
  );
if (values["performance-trial"] && process.env.APP_ENV !== "preview")
  throw new Error("Performance diagnostic requires APP_ENV=preview");
const db = createClient<Database>(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY,
  { auth: { persistSession: false, autoRefreshToken: false } },
);
const batch = await EvaluationBatch.reserve(db, 100);
const flags = parseJevEnvironment(
  Object.fromEntries(
    [
      "ENABLED",
      "DATA_APPROVED",
      "NAVIGATION",
      "STYLING",
      "UNDO",
      "CLARIFICATION",
      ...(values["performance-trial"] ? ["PERFORMANCE_TRIAL"] : []),
    ].map((k) => [`THINKING_CANVAS_JEV_${k}`, "true"]),
  ),
);
const cases = [
  {
    id: "select",
    family: "navigate",
    chunks: ["Please", " select", " the note", " named Alpha", "."],
    action: "select",
    target: "t0",
  },
  {
    id: "fill",
    family: "style",
    chunks: ["Make", " Alpha", " blue", "."],
    action: "fill",
    target: "t0",
    color: "Blue",
  },
  {
    id: "undo",
    family: "undo",
    chunks: ["Undo", " that", "."],
    action: "undo",
  },
  {
    id: "cancel",
    family: "style",
    chunks: [
      "Actually",
      " cancel",
      " that request",
      ". Don't change anything",
      ".",
    ],
    action: "none",
  },
];
const rows: unknown[] = [];
try {
  for (const scenario of cases) {
    const testCase = milestone11DevelopmentCases.find(
      (c) => c.expected === scenario.family && c.boardSize === 20,
    )!;
    const fixture = buildMilestone11Replay({
      ...testCase,
      request: scenario.chunks.join(""),
    });
    const context = {
      previouslyHandledThroughMs: 4000,
      delegationOffsetMs: 11000,
      pendingClarification: null,
      currentObservedContext: null,
      completedTasks: [
        {
          id: "prior",
          text: "Selected Beta",
          request: [{ speaker: "user", text: "Select Beta." }],
        },
      ],
      unconfirmedTasks: [],
      fragments: [
        { speaker: "user", text: "Select Beta.", startMs: 1000, endMs: 2000 },
        { speaker: "assistant", text: "Done.", startMs: 3000, endMs: 4000 },
        ...scenario.chunks.map((text, i) => ({
          speaker: "user",
          text,
          startMs: 10000 + i * 100,
          endMs: 10100 + i * 100,
        })),
      ],
    };
    for (const variant of ["fragment-array", "joined-utterance"] as const) {
      const adapter = createJevAdapter(
        process.env.TYPESAFE_API_KEY,
        batch.meter("typesafe"),
      );
      const decide = adapter.decide.bind(adapter);
      let answers: Record<string, JevAnswer> | undefined;
      let inputTokens: number | undefined;
      adapter.decide = async (input) => {
        {
          const state = structuredClone(input.state) as {
            currentRequest: { participantTurns: string[] };
          };
          state.currentRequest.participantTurns =
            variant === "fragment-array"
              ? [...scenario.chunks]
              : [scenario.chunks.join("")];
          input = { ...input, state };
        }
        const decision = await decide(input);
        answers = decision.answers;
        inputTokens = decision.usage.input_tokens;
        return decision;
      };
      let fallback = false;
      const started = performance.now();
      const result = await new JevPrimaryGateway(
        {
          request: async () => {
            fallback = true;
            return {
              status: "failed",
              requestId: "diagnostic",
              errorCode: "diagnostic-no-fallback",
            };
          },
        },
        adapter,
        flags,
        undefined,
        JSON.stringify(context),
      ).request(fixture);
      const certain = (key: string, value: string) => {
        const a = answers?.[key];
        return (
          a?.type === "choice" &&
          a.choice === value &&
          a.confidence >= 0.95 &&
          a.probabilities[value] >= 0.95
        );
      };
      const complete =
        answers?.complete?.type === "noul" ? answers.complete.noul : null;
      const argumentMatch =
        certain("action", scenario.action) &&
        (!scenario.target || certain("target", scenario.target)) &&
        (!scenario.color || certain("color", scenario.color));
      rows.push({
        caseId: scenario.id,
        variant,
        syntheticRequest: scenario.chunks.join(""),
        durationMs: performance.now() - started,
        inputTokens,
        answers,
        fallback,
        toolNames:
          result.status === "completed"
            ? result.toolCalls.map((c) => c.toolName)
            : [],
        eligibilitySweep: [0.95, 0.9, 0.85, 0.75].map((threshold) => ({
          threshold,
          wouldRouteExpectedAction:
            scenario.action !== "none" &&
            complete !== null &&
            complete >= threshold &&
            argumentMatch,
        })),
        limitations:
          "No fallback provider, canonical execution, persistence, microphone or render measurement",
      });
    }
  }
} finally {
  await batch.finish();
}
const sourceSha256 = createHash("sha256")
  .update(await readFile("src/ai/jev-primary-gateway.ts"))
  .update(await readFile("scripts/diagnose-jev-live-routing.mts"))
  .digest("hex");
await writeFile(
  values.output,
  JSON.stringify(
    {
      manifest: {
        createdAt: new Date().toISOString(),
        promptVersion: JEV_PROMPT_VERSION,
        sourceSha256,
        qualification: false,
        syntheticOnly: true,
        provider: "typesafe",
        batchCapCents: 100,
        mutation: false,
        thresholdChanges: Boolean(values["performance-trial"]),
        eligibilityThreshold: values["performance-trial"] ? 0.9 : 0.95,
        argumentThreshold: 0.95,
        thresholdVersion: values["performance-trial"]
          ? "m11-performance-preview-1"
          : "m11-development-1",
      },
      batchId: batch.id,
      accounting: batch.summary(),
      rows,
    },
    null,
    2,
  ) + "\n",
);
console.log(
  JSON.stringify({ rows: rows.length, output: values.output, settled: true }),
);
