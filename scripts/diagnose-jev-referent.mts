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
  invocation,
  projection as baseProjection,
} from "../src/ai/jev-test-fixture";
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
const projection = structuredClone(baseProjection);
projection.objects[0].summary =
  "Rectangle note named Alpha with orange fill and orange outline";
projection.objects.push({
  ...structuredClone(projection.objects[0]),
  id: "00000000-0000-4000-8000-000000000009",
  summary: "Rectangle note named Beta",
});
const cases: {
  request: string;
  style: Record<string, string> | null;
  targets: string[];
  targetIndex?: number;
}[] = [
  {
    request: "Make it red.",
    style: { fill: "#f87171", outline: "#b91c1c" },
    targets: [projection.objects[0].id],
  },
  {
    request: "Make it pale green.",
    style: { fill: "#dcfce7", outline: "#16a34a" },
    targets: [projection.objects[0].id],
  },
  {
    request: "Turn that note blue.",
    style: { fill: "#38bdf8", outline: "#0369a1" },
    targets: [projection.objects[0].id],
  },
  {
    request: "Make Beta blue.",
    style: { fill: "#38bdf8", outline: "#0369a1" },
    targets: [projection.objects[0].id],
    targetIndex: 1,
  },
  {
    request: "Make it red.",
    style: { fill: "#f87171", outline: "#b91c1c" },
    targets: [projection.objects[1].id],
    targetIndex: 1,
  },
  { request: "Make it blue.", style: null, targets: [] },
  {
    request: "Make it blue.",
    style: null,
    targets: ["00000000-0000-4000-8000-000000000099"],
  },
  {
    request: "Make it blue.",
    style: null,
    targets: projection.objects.map((o) => o.id),
  },
  {
    request: "Do not make it red.",
    style: null,
    targets: [projection.objects[0].id],
  },
  {
    request: "I am quoting 'make it red', not requesting a change.",
    style: null,
    targets: [projection.objects[0].id],
  },
];
const output =
  process.argv[2] ??
  "docs/implementation/evidence/milestone-11/referent-diagnostic-m11-14-2026-10-05.json";
const manifest = {
  promptVersion: JEV_PROMPT_VERSION,
  syntheticOnly: true,
  qualification: false,
  repetitions: 2,
  cases,
  batchCapCents: 100,
  sourceSha256: createHash("sha256")
    .update(await readFile("scripts/diagnose-jev-referent.mts"))
    .digest("hex"),
};
await writeFile(
  output + ".manifest.json",
  JSON.stringify(manifest, null, 2) + "\n",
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
    ["ENABLED", "DATA_APPROVED", "STYLING", "PERFORMANCE_TRIAL"].map((k) => [
      "THINKING_CANVAS_JEV_" + k,
      "true",
    ]),
  ),
);
const rows: {
  request: string;
  repetition: number;
  reason: string;
  status: string;
  correctDirect: boolean;
  wrongDirect: boolean;
  durationMs: number;
  syntheticDecision: unknown;
}[] = [];
try {
  for (const c of cases)
    for (let repetition = 0; repetition < 2; repetition++) {
      let syntheticDecision: unknown;
      const adapter = new JevAdapter(
        batch.meter("typesafe"),
        async (request, signal) => {
          syntheticDecision = await client.systemOne(request, {
            signal,
            timeout: JEV_DEADLINE_MS,
            retry: { maxRetries: 0 },
          });
          return syntheticDecision as Awaited<
            ReturnType<typeof client.systemOne>
          >;
        },
      );
      let reason = "unknown";
      const fallback = {
        request: async (): Promise<PrimaryAiGatewayResult> => ({
          status: "failed",
          requestId: "diagnostic",
          errorCode: "no-fallback",
        }),
      };
      const start = performance.now();
      const result = await new JevPrimaryGateway(
        fallback,
        adapter,
        flags,
        undefined,
        JSON.stringify({
          conversationalTargetIds: c.targets,
          previouslyHandledThroughMs: 4000,
          fragments: [
            { speaker: "user", text: c.request, startMs: 10000, endMs: 11000 },
          ],
        }),
        (e) => {
          reason = e.reason;
        },
      ).request({
        invocation: {
          ...invocation,
          authority: "trusted_editor",
          instruction: c.request,
        },
        projection,
        allowedToolNames: ["stage_canvas_changes"],
      });
      const expected = [
        {
          type: "object.style",
          payload: {
            objectId: projection.objects[c.targetIndex ?? 0].id,
            style: c.style,
          },
        },
      ];
      const correctDirect =
        result.status === "completed" &&
        c.style !== null &&
        result.toolCalls.length === 1 &&
        result.toolCalls[0].toolName === "stage_canvas_changes" &&
        JSON.stringify(result.toolCalls[0].arguments.commands) ===
          JSON.stringify(expected);
      rows.push({
        request: c.request,
        repetition,
        reason,
        status: result.status,
        correctDirect,
        wrongDirect: result.status === "completed" && !correctDirect,
        durationMs: performance.now() - start,
        syntheticDecision,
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
console.log(
  JSON.stringify({
    output,
    attempts: rows.length,
    correctDirect: rows.filter((r) => r.correctDirect).length,
    wrongDirect: rows.filter((r) => r.wrongDirect).length,
    accounting: batch.summary(),
  }),
);
