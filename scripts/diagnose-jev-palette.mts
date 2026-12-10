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
const cases: { request: string; style: Record<string, string> | null }[] = [
  {
    request: "Make Alpha blue.",
    style: { fill: "#38bdf8", outline: "#0369a1" },
  },
  {
    request: "Change Alpha's color to blue.",
    style: { fill: "#38bdf8", outline: "#0369a1" },
  },
  {
    request: "Use the blue swatch for Alpha.",
    style: { fill: "#38bdf8", outline: "#0369a1" },
  },
  {
    request: "Make Alpha light blue.",
    style: { fill: "#dbeafe", outline: "#2563eb" },
  },
  { request: "Change only Alpha's fill to blue.", style: { fill: "#38bdf8" } },
  {
    request: "Make Alpha's background blue; keep its orange outline.",
    style: { fill: "#38bdf8" },
  },
  { request: "Make Alpha's outline blue.", style: { outline: "#0369a1" } },
  {
    request: "Change only Alpha's border to light blue.",
    style: { outline: "#2563eb" },
  },
  { request: "Do not make Alpha blue.", style: null },
  {
    request:
      "I am quoting the phrase 'make Alpha blue', not requesting a change.",
    style: null,
  },
];
const output =
  process.argv[2] ??
  "docs/implementation/evidence/milestone-11/palette-diagnostic-m11-13-2026-10-05.json";
const manifest = {
  promptVersion: JEV_PROMPT_VERSION,
  syntheticOnly: true,
  qualification: false,
  repetitions: 2,
  cases,
  batchCapCents: 100,
  sourceSha256: createHash("sha256")
    .update(await readFile("scripts/diagnose-jev-palette.mts"))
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
}[] = [];
try {
  for (const c of cases)
    for (let repetition = 0; repetition < 2; repetition++) {
      const adapter = new JevAdapter(
        batch.meter("typesafe"),
        (request, signal) =>
          client.systemOne(request, {
            signal,
            timeout: JEV_DEADLINE_MS,
            retry: { maxRetries: 0 },
          }),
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
        undefined,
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
          payload: { objectId: projection.objects[0].id, style: c.style },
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
