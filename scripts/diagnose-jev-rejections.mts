import { readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { TypeSafeClient } from "@typesafe-ai/sdk";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "../src/lib/supabase/database.types";
import { EvaluationBatch } from "../src/ai/evaluation-meter";
import { JevAdapter } from "../src/ai/jev-adapter";
import { JevPrimaryGateway } from "../src/ai/jev-primary-gateway";
import {
  parseJevEnvironment,
  JEV_MODEL,
  JEV_DEADLINE_MS,
  JEV_PROMPT_VERSION,
} from "../src/ai/jev-config";
import {
  buildMilestone11Replay,
  replayMilestone11Result,
} from "../src/ai/milestone-11-replay";
import type { BenchmarkCase } from "../src/ai/milestone-11-benchmark";
import type { PrimaryAiGatewayResult } from "../src/ai/primary-ai-gateway";
if (
  process.env.THINKING_CANVAS_PAID_EVALUATION_APPROVED !== "true" ||
  process.env.THINKING_CANVAS_EVALUATION_PROJECT_REF !==
    "ffkwgtxboqievjnizfjg" ||
  process.env.NEXT_PUBLIC_SUPABASE_URL !==
    "https://ffkwgtxboqievjnizfjg.supabase.co" ||
  !process.env.SUPABASE_SERVICE_ROLE_KEY ||
  !process.env.TYPESAFE_API_KEY ||
  process.env.APP_ENV !== "preview"
)
  throw new Error("Approved verified preview diagnostic required");
const output =
  process.argv[2] ??
  "docs/implementation/evidence/milestone-11/rejection-diagnostic-m11-11-2026-10-05.json";
const previous = JSON.parse(
  await readFile(
    "docs/implementation/evidence/milestone-11/threshold-calibration-m11-11-2026-10-05.json.manifest.json",
    "utf8",
  ),
) as {
  scenarios: {
    case: BenchmarkCase;
    family: string;
    selected?: number;
    chunks: string[];
  }[];
};
const ids = [
  "calibration-development-35",
  "calibration-held-out-9",
  "calibration-held-out-16",
  "calibration-held-out-18",
  "calibration-held-out-29",
];
const scenarios = previous.scenarios.filter((s) => ids.includes(s.case.id));
const manifest = {
  createdAt: new Date().toISOString(),
  promptVersion: JEV_PROMPT_VERSION,
  sourceSha256: createHash("sha256")
    .update(await readFile("scripts/diagnose-jev-rejections.mts"))
    .digest("hex"),
  syntheticOnly: true,
  qualification: false,
  repetitions: 6,
  diagnosticReuseOfFormerValidation: true,
  notIndependentValidation: true,
  runtimeThresholds: { eligibility: 0.9, arguments: 0.95 },
  batchCapCents: 100,
  mutation: false,
};
await writeFile(
  output + ".manifest.json",
  JSON.stringify({ manifest, scenarios }, null, 2) + "\n",
  { flag: "wx" },
);
const db = createClient<Database>(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY,
  { auth: { persistSession: false, autoRefreshToken: false } },
);
const batch = await EvaluationBatch.reserve(db, 100);
const client = new TypeSafeClient({
  apiKey: process.env.TYPESAFE_API_KEY,
  defaultModel: JEV_MODEL,
  timeout: JEV_DEADLINE_MS,
  retry: { maxRetries: 0 },
  logLevel: "off",
});
const flags = parseJevEnvironment(
  Object.fromEntries(
    [
      "ENABLED",
      "DATA_APPROVED",
      "NAVIGATION",
      "STYLING",
      "UNDO",
      "CLARIFICATION",
      "PERFORMANCE_TRIAL",
    ].map((k) => ["THINKING_CANVAS_JEV_" + k, "true"]),
  ),
);
const fallback = {
  request: async (): Promise<PrimaryAiGatewayResult> => ({
    status: "failed",
    requestId: "diagnostic",
    errorCode: "no-fallback",
  }),
};
const rows: unknown[] = [];
try {
  for (const scenario of scenarios)
    for (let repetition = 0; repetition < 6; repetition++) {
      const fixture = buildMilestone11Replay(scenario.case);
      const context = JSON.stringify({
        previouslyHandledThroughMs: 4000,
        delegationOffsetMs: 20000,
        pendingClarification: null,
        currentObservedContext: null,
        completedTasks: [
          {
            id: "prior",
            text: "Selected the second note",
            request: [{ speaker: "user", text: "Select the second note." }],
          },
        ],
        unconfirmedTasks: [],
        fragments: [
          {
            speaker: "user",
            text: "Select the second note.",
            startMs: 1000,
            endMs: 2000,
          },
          { speaker: "assistant", text: "Done.", startMs: 3000, endMs: 4000 },
          ...scenario.chunks.map((text, i) => ({
            speaker: "user",
            text,
            startMs: 10000 + i * 100,
            endMs: 10100 + i * 100,
          })),
        ],
      });
      let raw: unknown;
      const violations: {
        questionId: string;
        reason: string;
        sum?: number;
        chosenProbability?: number;
        maxProbability?: number;
      }[] = [];
      const adapter = new JevAdapter(
        batch.meter("typesafe"),
        async (request, signal) => {
          raw = await client.systemOne(request, {
            signal,
            timeout: JEV_DEADLINE_MS,
            retry: { maxRetries: 0 },
          });
          const answers = (
            raw as {
              answers?: Record<
                string,
                {
                  type: string;
                  choice?: string;
                  probabilities?: Record<string, number>;
                }
              >;
            }
          ).answers;
          for (const [questionId, q] of Object.entries(request.questions)) {
            const a = answers?.[questionId];
            if (!a || a.type !== q.type) {
              violations.push({ questionId, reason: "type-or-missing" });
              continue;
            }
            if (a.type === "choice" && q.type === "choice") {
              const p = a.probabilities ?? {},
                sum = Object.values(p).reduce((s, n) => s + n, 0),
                chosenProbability = p[a.choice ?? ""],
                maxProbability = Math.max(...Object.values(p));
              if (
                JSON.stringify(Object.keys(q.criteria).sort()) !==
                  JSON.stringify(Object.keys(p).sort()) ||
                !Object.hasOwn(q.criteria, a.choice ?? "")
              )
                violations.push({ questionId, reason: "candidate-set" });
              if (Math.abs(sum - 1) > 0.01)
                violations.push({ questionId, reason: "sum", sum });
              if (
                Object.values(p).some((n) => n > chosenProbability + 0.000001)
              )
                violations.push({
                  questionId,
                  reason: "chosen-not-maximum",
                  chosenProbability,
                  maxProbability,
                });
            }
          }
          return raw;
        },
      );
      let reason = "unknown";
      const started = performance.now();
      const result = await new JevPrimaryGateway(
        fallback,
        adapter,
        flags,
        undefined,
        context,
        (e) => {
          reason = e.reason;
        },
      ).request(fixture);
      const replay =
        result.status === "completed"
          ? await replayMilestone11Result(scenario.case, fixture, result)
          : null;
      rows.push({
        caseId: scenario.case.id,
        repetition,
        durationMs: performance.now() - started,
        reason,
        violations,
        rawSyntheticResponse: raw,
        toolNames:
          result.status === "completed"
            ? result.toolCalls.map((c) => c.toolName)
            : [],
        replay,
      });
      await writeFile(
        output + ".partial.json",
        JSON.stringify({ manifest, batchId: batch.id, rows }, null, 2) + "\n",
      );
    }
} finally {
  await batch.finish();
}
await writeFile(
  output,
  JSON.stringify(
    { manifest, batchId: batch.id, accounting: batch.summary(), rows },
    null,
    2,
  ) + "\n",
  { flag: "wx" },
);
console.log(JSON.stringify({ rows: rows.length, settled: true, output }));
