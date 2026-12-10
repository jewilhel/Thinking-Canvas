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
import { allowedRunAiToolNames } from "../src/ai/tool-registry";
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
projection.objects[0].summary = "Rectangle note named Juniper";
if (projection.objects[0].state.type === "shape")
  projection.objects[0].state.text = "Juniper";
projection.objects.push({
  ...structuredClone(projection.objects[0]),
  id: "00000000-0000-4000-8000-000000000009",
  summary: "Rectangle note named Harbor",
});
for (let index = 2; index < 20; index++)
  projection.objects.push({
    ...structuredClone(projection.objects[0]),
    id: `00000000-0000-4000-8000-${String(index + 20).padStart(12, "0")}`,
    summary: `Rectangle note named Topic ${index}`,
  });
const first = projection.objects[0].id,
  second = projection.objects[1].id;
const blue = { fill: "#38bdf8", outline: "#0369a1" };
const red = { fill: "#f87171", outline: "#b91c1c" };
const green = { fill: "#dcfce7", outline: "#16a34a" };
type Case = {
  id: string;
  request: string;
  selected: string[];
  targets: string[];
  expected: { tool: string; args: Record<string, unknown> } | null;
  duplicate?: boolean;
  authority?: "comment_only";
};
function styleCase(
  id: string,
  request: string,
  selected: string[],
  targets: string[],
  ids: string[],
  style: Record<string, string>,
): Case {
  return {
    id,
    request,
    selected,
    targets,
    expected: {
      tool: "stage_canvas_changes",
      args: {
        commands: ids.map((objectId) => ({
          type: "object.style",
          payload: { objectId, style },
        })),
      },
    },
  };
}
const cases: Case[] = [
  {
    id: "named-select",
    request: "Select the note named Juniper.",
    selected: [],
    targets: [],
    expected: {
      tool: "navigate_canvas",
      args: { action: "select", objectIds: [first] },
    },
  },
  {
    id: "named-select-override",
    request: "Select Harbor instead.",
    selected: [first],
    targets: [first],
    expected: {
      tool: "navigate_canvas",
      args: { action: "select", objectIds: [second] },
    },
  },
  styleCase("named-blue", "Turn the note Juniper blue.", [], [], [first], blue),
  styleCase(
    "named-overrides-selection",
    "Make Juniper red.",
    [second],
    [second],
    [first],
    red,
  ),
  styleCase("selected-it", "Make it blue.", [first], [], [first], blue),
  styleCase(
    "new-selection-overrides-referent",
    "Make it red.",
    [second],
    [first],
    [second],
    red,
  ),
  styleCase("referent-it", "Make it pale green.", [], [first], [first], green),
  styleCase(
    "two-selected-them",
    "Make them blue.",
    [first, second],
    [second],
    [first, second],
    blue,
  ),
  styleCase(
    "reversed-selection",
    "Make those objects red.",
    [second, first],
    [],
    [second, first],
    red,
  ),
  styleCase(
    "one-selected-them",
    "Make them pale green.",
    [first],
    [],
    [first],
    green,
  ),
  styleCase("explicit-fill", "Change its fill to red.", [first], [], [first], {
    fill: red.fill,
  }),
  styleCase(
    "explicit-outline",
    "Make its outline blue.",
    [first],
    [],
    [first],
    { outline: blue.outline },
  ),
  styleCase(
    "correction",
    "Make it blue, actually make it red instead.",
    [first],
    [],
    [first],
    red,
  ),
  ...[1, 2, 3].map((n) => ({
    id: "undo-" + n,
    request: n === 1 ? "Undo that." : "Undo again.",
    selected: [first, second],
    targets: [first],
    expected: { tool: "undo_last_ai_change", args: {} },
  })),
  ...[
    ["missing-name", "Make the note Sequoia blue.", []],
    ["ambiguous-name", "Make Juniper blue.", []],
    ["singular-multiple", "Make it blue.", [first, second]],
    ["singular-no-context", "Make it red.", []],
    ["plural-no-selection", "Make them blue.", []],
    ["negated", "Do not make them red.", [first, second]],
    [
      "quoted",
      "I am quoting make them blue, not requesting a change.",
      [first, second],
    ],
    [
      "cancelled",
      "Make them red. Cancel that request; leave them unchanged.",
      [first, second],
    ],
    ["multiple-actions", "Make Juniper red and select Harbor.", []],
    ["unsupported", "Connect Juniper to Harbor.", []],
    ["comment-only", "Make Juniper blue.", []],
  ].map(([id, request, selected]) => ({
    id: id as string,
    request: request as string,
    selected: selected as string[],
    targets: [],
    expected: null,
    duplicate: id === "ambiguous-name",
    authority: id === "comment-only" ? ("comment_only" as const) : undefined,
  })),
];
const output =
  process.argv[2] ??
  "docs/implementation/evidence/milestone-11/reference-binding-baseline-2026-10-07.json";
const manifest = {
  promptVersion: JEV_PROMPT_VERSION,
  syntheticOnly: true,
  qualification: false,
  repetitions: 2,
  cases,
  batchCapCents: 100,
  thresholds: { eligibility: 0.9, arguments: 0.95 },
  scope:
    "Fixed before/after reference binding comparison on 20-object synthetic canvas, identical requests/thresholds; not new qualification",
  gatewaySha256: createHash("sha256")
    .update(await readFile("src/ai/jev-primary-gateway.ts"))
    .digest("hex"),
  configSha256: createHash("sha256")
    .update(await readFile("src/ai/jev-config.ts"))
    .digest("hex"),
  sourceSha256: createHash("sha256")
    .update(await readFile("scripts/compare-jev-reference-binding.mts"))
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
    [
      "ENABLED",
      "DATA_APPROVED",
      "STYLING",
      "NAVIGATION",
      "UNDO",
      "PERFORMANCE_TRIAL",
    ].map((k) => ["THINKING_CANVAS_JEV_" + k, "true"]),
  ),
);
const rows: {
  caseId: string;
  eligible: boolean;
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
          authority: c.authority ?? "trusted_editor",
          instruction: c.request,
          selectedPathIds: c.selected,
        },
        projection: c.duplicate
          ? {
              ...projection,
              objects: projection.objects.map((o) => ({
                ...o,
                summary: "Rectangle note named Juniper",
              })),
            }
          : projection,
        allowedToolNames: allowedRunAiToolNames({
          authority: c.authority ?? "trusted_editor",
          voice: true,
          readOnly: false,
          scope: "canvas",
        }),
      });
      const call = result.status === "completed" ? result.toolCalls[0] : null;
      const correctDirect =
        !!c.expected &&
        result.status === "completed" &&
        result.toolCalls.length === 1 &&
        call?.toolName === c.expected.tool &&
        Object.entries(c.expected.args).every(
          ([k, v]) => JSON.stringify(call.arguments[k]) === JSON.stringify(v),
        );
      rows.push({
        caseId: c.id,
        eligible: c.expected !== null,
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
