import { parseArgs } from "node:util";
import { readFile, writeFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import OpenAI from "openai";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import type { Database } from "../src/lib/supabase/database.types";
import { EvaluationBatch } from "../src/ai/evaluation-meter";
import { createJevAdapter } from "../src/ai/jev-adapter";
import {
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
  voiceEndingFixtureContext,
  voiceEndingFixtures,
} from "../src/voice/ending-evaluation-fixtures";
import {
  voiceBackendUnits,
  voiceBackendReservationUnits,
} from "../src/voice/live-delegation-contract";
import { phasePercentiles } from "../src/ai/execution-trace";

// This initial harness compares BOTH ending/routing labels. It is not an AS-009 replay.
const { values } = parseArgs({
  options: {
    arm: { type: "string", default: "A" },
    repetitions: { type: "string", default: "3" },
    "batch-cents": { type: "string", default: "500" },
    output: { type: "string" },
    paid: { type: "boolean", default: false },
  },
});
const arm = z.enum(["A", "B", "C", "D", "D-5.6"]).parse(values.arm);
const repetitions = z.coerce
  .number()
  .int()
  .min(1)
  .max(10)
  .parse(values.repetitions);
const batchCents = z.coerce
  .number()
  .int()
  .min(1)
  .max(500)
  .parse(values["batch-cents"]);
const model = arm === "C" || arm === "D" ? "gpt-6-luna" : "gpt-5.6-luna";
const untracked = execFileSync(
  "git",
  ["ls-files", "--others", "--exclude-standard", "-z"],
  { encoding: "utf8" },
)
  .split("\0")
  .filter(Boolean)
  .sort();
const workspaceHash = createHash("sha256").update(
  execFileSync("git", ["diff", "HEAD"]),
);
for (const path of untracked)
  workspaceHash.update(path).update(await readFile(path));
const manifest = {
  version: 1,
  arm,
  model,
  jevModel: JEV_MODEL,
  promptVersion: JEV_PROMPT_VERSION,
  thresholdVersion: JEV_THRESHOLD_VERSION,
  codeRevision: execFileSync("git", ["rev-parse", "HEAD"], {
    encoding: "utf8",
  }).trim(),
  workspaceDiffSha256: workspaceHash.digest("hex"),
  fixtureCount: voiceEndingFixtures.length,
  repetitions,
  batchCents,
  fixtureSet: "seven-ending-regressions-runtime-receipts-v2",
  qualification: false,
  pricingDate: "2026-09-29",
  endingRequestSha256: createHash("sha256")
    .update(JSON.stringify(voiceEndingRequest(model, "")))
    .digest("hex"),
  jevQuestionsSha256: createHash("sha256")
    .update(JSON.stringify(jevTurnQuestions))
    .digest("hex"),
};
if (!values.paid) {
  console.log(
    JSON.stringify({ manifest, status: "dry-run", providerCalls: 0 }),
  );
  process.exit(0);
}
if (!values.output)
  throw new Error("Paid evaluation requires a sanitized output artifact");
// Deliberate gate: hosted writes and central ledger deployment require human approval.
if (process.env.THINKING_CANVAS_PAID_EVALUATION_APPROVED !== "true")
  throw new Error("Hosted evaluation writes require explicit approval");
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (
  !url ||
  !serviceKey ||
  !url.endsWith(".supabase.co") ||
  !process.env.THINKING_CANVAS_EVALUATION_PROJECT_REF ||
  new URL(url).hostname !==
    `${process.env.THINKING_CANVAS_EVALUATION_PROJECT_REF}.supabase.co`
)
  throw new Error("Verified shared hosted allowance target required");
if (
  !process.env.OPENAI_API_KEY ||
  ((arm === "D" || arm === "D-5.6") && !process.env.TYPESAFE_API_KEY)
)
  throw new Error("Provider credentials unavailable");
const db = createClient<Database>(url, serviceKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const batch = await EvaluationBatch.reserve(db, batchCents);
const openai = new OpenAI({ timeout: 35000, maxRetries: 0 });
const meter = batch.meter("openai");
const jev = process.env.TYPESAFE_API_KEY
  ? createJevAdapter(process.env.TYPESAFE_API_KEY, batch.meter("typesafe"))
  : null;
const rows: {
  fixtureId: number;
  repetition: number;
  jevProbabilities?: Record<string, number>;
  end?: boolean;
  canvasAction?: boolean;
  error?: "attempt_failed";
  jevOutcome?:
    | "accepted"
    | "uncertain"
    | "timeout"
    | "invalid-output"
    | "provider-failure";
  passed: boolean;
  latencyMs: number;
  fallback: boolean;
}[] = [];
let failures = 0;
try {
  for (let repetition = 1; repetition <= repetitions; repetition++)
    for (const [fixtureId, fixture] of voiceEndingFixtures.entries()) {
      const text = JSON.stringify(voiceEndingFixtureContext(fixtureId));
      const start = performance.now();
      let decision: { end: boolean; canvasAction: boolean } | null = null;
      let jevProbabilities: Record<string, number> | undefined;
      let fallback = true;
      let jevOutcome: (typeof rows)[number]["jevOutcome"];
      try {
        if ((arm === "D" || arm === "D-5.6") && jev) {
          const result = await jev
            .decide({
              state: JSON.parse(text),
              questions: jevTurnQuestions,
              dataClass: "synthetic",
              participantDataApproved: false,
            })
            .catch((error: unknown) => {
              const name = error instanceof Error ? error.name : "";
              jevOutcome =
                name === "TimeoutError" || name === "AbortError"
                  ? "timeout"
                  : name === "ZodError"
                    ? "invalid-output"
                    : "provider-failure";
              return null;
            });
          if (result) {
            jevProbabilities = Object.fromEntries(
              Object.entries(result.answers).map(([id, a]) => [
                id,
                a.type === "noul" ? a.noul : NaN,
              ]),
            );
            decision = composeJevTurn(result.answers);
            fallback = decision === null;
            jevOutcome = decision ? "accepted" : "uncertain";
          }
        }
        if (!decision) {
          const request = voiceEndingRequest(model, text);
          const maximum = voiceBackendReservationUnits(
            model,
            new TextEncoder().encode(JSON.stringify(request)).length,
            512,
          )!;
          const reservation = await meter.reserve(maximum);
          let charged: number | null = null;
          try {
            const result = await openai.responses.create(request);
            if (result.usage)
              charged = voiceBackendUnits(
                model,
                result.usage.input_tokens,
                result.usage.output_tokens,
                result.usage.input_tokens_details,
              );
            decision = z
              .object({ end: z.boolean(), canvasAction: z.boolean() })
              .parse(JSON.parse(result.output_text));
          } finally {
            await meter.settle(reservation, charged);
          }
        }
        const passed =
          decision.end === fixture.expected &&
          decision.canvasAction === fixture.expectedCanvasAction;
        if (!passed) failures++;
        rows.push({
          fixtureId,
          repetition,
          ...decision,
          passed,
          latencyMs: performance.now() - start,
          fallback,
          jevOutcome,
          jevProbabilities,
        });
      } catch {
        failures++;
        rows.push({
          fixtureId,
          repetition,
          passed: false,
          error: "attempt_failed",
          latencyMs: performance.now() - start,
          fallback,
          jevOutcome,
          jevProbabilities,
        });
      }
    }
} finally {
  let settlement: "settled" | "reconciliation-required" = "settled";
  try {
    await batch.finish();
  } catch {
    settlement = "reconciliation-required";
    failures++;
  }
  await writeFile(
    values.output,
    JSON.stringify(
      {
        manifest,
        batchId: batch.id,
        settlement,
        accounting: batch.summary(),
        rows,
        summary: {
          expectedAttempts: voiceEndingFixtures.length * repetitions,
          attempted: rows.length,
          successful: rows.filter((row) => row.passed).length,
          failures,
          latency: phasePercentiles(rows.map((row) => row.latencyMs)),
        },
      },
      null,
      2,
    ),
  );
}
process.exitCode = failures ? 1 : 0;
