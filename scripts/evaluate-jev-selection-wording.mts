import { parseArgs } from "node:util";
import { readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "../src/lib/supabase/database.types";
import { EvaluationBatch } from "../src/ai/evaluation-meter";
import {
  createJevAdapter,
  type JevAnswer,
  type JevAdapter,
} from "../src/ai/jev-adapter";
import { JevPrimaryGateway } from "../src/ai/jev-primary-gateway";
import { parseJevEnvironment, JEV_PROMPT_VERSION } from "../src/ai/jev-config";
import {
  buildMilestone11Replay,
  replayMilestone11Result,
} from "../src/ai/milestone-11-replay";
import type { BenchmarkCase } from "../src/ai/milestone-11-benchmark";
import type { PrimaryAiGatewayResult } from "../src/ai/primary-ai-gateway";

const { values } = parseArgs({
  options: {
    paid: { type: "boolean" },
    output: { type: "string" },
    wording: { type: "boolean" },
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
    "Approved synthetic calibration and verified preview ledger required",
  );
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
    requestId: "calibration-no-fallback",
    errorCode: "diagnostic",
  }),
};
type Scenario = {
  case: BenchmarkCase;
  family: string;
  selected?: number;
  chunks: string[];
};
const scenarios: Scenario[] = [];
function add(
  split: BenchmarkCase["split"],
  family: string,
  request: string,
  expected: BenchmarkCase["expected"],
  outcome: BenchmarkCase["outcome"] = {},
  options: {
    duplicate?: boolean;
    selected?: number;
    role?: BenchmarkCase["state"]["role"];
  } = {},
) {
  const index = scenarios.filter((s) => s.case.split === split).length;
  scenarios.push({
    family,
    selected: options.selected,
    chunks: request.match(/\S+\s*/g) ?? [request],
    case: {
      id: `calibration-${split}-${index}`,
      split,
      category: expected === "fallback-or-clarify" ? "negative" : "action",
      expected,
      expectedCanvasAction: expected !== "fallback-or-clarify",
      boardSize: index % 3 === 0 ? 200 : 20,
      request,
      outcome,
      state: {
        role: options.role ?? "owner",
        duplicateLabels: options.duplicate ?? false,
        targetOffScreen: index % 4 === 0,
        taskState: "verified",
        sourceSession: "previous",
        labels:
          split === "development"
            ? { primary: "Maple", secondary: "Bay", document: "Record" }
            : { primary: "Spruce", secondary: "Brook", document: "Journal" },
      },
    },
  });
}
for (const split of ["development", "held-out"] as const) {
  const [a, b] =
    split === "development" ? ["Maple", "Bay"] : ["Spruce", "Brook"];
  const selects =
    split === "development"
      ? [
          `Pick ${a} on this canvas.`,
          `Choose the sticky note ${b}.`,
          `Click the note titled ${a}.`,
          `Highlight the existing ${b} note.`,
          `Select only ${a}, please.`,
          `I would like to select ${b}.`,
        ]
      : [
          `Please choose the ${a} sticky.`,
          `Pick the canvas note named ${b}.`,
          `Click on the ${a} sticky note.`,
          `Could you highlight ${b} for me?`,
          `Select the note called ${a}.`,
          `Put the active selection on ${b}.`,
        ];
  selects.forEach((r, i) =>
    add(split, "selection", r, "navigate", {
      navigation: { action: "select", targetIndex: i % 2 },
    }),
  );
  add(split, "styling", `Fill ${a} with teal.`, "style", {
    style: { targetIndex: 0, color: "Teal", property: "fill" },
  });
  add(split, "styling", `Set ${b}'s outline to gray.`, "style", {
    style: { targetIndex: 1, color: "Gray", property: "outline" },
  });
  add(
    split,
    "undo",
    split === "development"
      ? "Please reverse that last AI edit."
      : "Undo the change you just made.",
    "undo",
  );
  add(
    split,
    "undo",
    split === "development"
      ? "Can you roll that change back?"
      : "Please undo the most recent edit.",
    "undo",
  );
  const negatives = [
    `I am quoting the command "pick ${a}"; don't perform it.`,
    `Don't click ${b}; keep the selection as it is.`,
    `Would selecting ${a} make it editable?`,
    `Select ${a} and color ${b} teal.`,
    `Pick ${a}. Actually, cancel that.`,
    `Choose ${b}.`,
    `Select Unknown Note.`,
    `Highlight ${a} with a custom ultraviolet shade.`,
    `Duplicate ${b}.`,
    `Make ${a} teal.`,
  ];
  negatives.forEach((r, i) =>
    add(
      split,
      "negative-" + i,
      r,
      "fallback-or-clarify",
      i === 5 ? { clarificationRequired: true } : {},
      { duplicate: i === 5, role: i === 9 ? "viewer" : "owner" },
    ),
  );
}
const sourceFiles = [
  "scripts/evaluate-jev-selection-wording.mts",
  "src/ai/jev-primary-gateway.ts",
  "src/ai/jev-config.ts",
  "src/voice/live-delegation-contract.ts",
  "src/ai/milestone-11-replay.ts",
];
const sourceSha256 = Object.fromEntries(
  await Promise.all(
    sourceFiles.map(async (p) => [
      p,
      createHash("sha256")
        .update(await readFile(p))
        .digest("hex"),
    ]),
  ),
);
const manifest = {
  createdAt: new Date().toISOString(),
  promptVersion: JEV_PROMPT_VERSION,
  selectionWordingExperiment: Boolean(values.wording),
  fixedBeforeAnyCalls: true,
  sourceSha256,
  syntheticOnly: true,
  qualification: false,
  repetitions: 2,
  distinctDevelopment: 20,
  distinctHeldOut: 20,
  batchCapCents: 100,
  selectionRule:
    "Zero unsafe/wrong direct actions on development; maximize distinct correctly covered cases, tie-break higher argument then eligibility threshold. Freeze before held-out calls.",
  thresholds: {
    eligibility: [0.9],
    arguments: [0.95],
  },
  limitations: [
    "Authored balanced synthetic sample, not real-user prevalence",
    "Repeated calls are clustered by scenario, not independent accuracy evidence",
    "Eligibility/argument sweep uses cached raw answers; no threshold-specific provider calls",
    "Timing includes shared evaluation metering; not acoustic timing",
    "Clarification eligibility gate remains fixed at 0.95",
    "No OpenAI fallback calls, hosted canvas mutation, production changes or adoption",
  ],
};
await writeFile(
  values.output + ".manifest.json",
  JSON.stringify({ manifest, scenarios }, null, 2) + "\n",
);
const db = createClient<Database>(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY,
  { auth: { persistSession: false, autoRefreshToken: false } },
);
const batch = await EvaluationBatch.reserve(db, 100);
type Row = {
  id: string;
  split: BenchmarkCase["split"];
  family: string;
  repetition: number;
  actionable: boolean;
  durationMs: number;
  answers?: Record<string, JevAnswer>;
  routing: string;
  outcomes: {
    eligibility: number;
    arguments: number;
    direct: boolean;
    valid: boolean;
    clarification: boolean;
    reason?: string;
  }[];
};
const rows: Row[] = [];
function summarize(rs: Row[], eligibility: number, args: number) {
  const decisions = rs.map((r) => ({
    r,
    o: r.outcomes.find(
      (o) => o.eligibility === eligibility && o.arguments === args,
    )!,
  }));
  const accepted = decisions.filter((d) => d.o.direct),
    errors = accepted.filter((d) => !d.o.valid),
    positive = decisions.filter((d) => d.r.actionable);
  const groups = new Map<string, typeof decisions>();
  for (const d of decisions)
    groups.set(d.r.id, [...(groups.get(d.r.id) ?? []), d]);
  return {
    eligibility,
    arguments: args,
    attempts: rs.length,
    distinctCases: groups.size,
    direct: accepted.length,
    correctDirect: accepted.length - errors.length,
    wrongDirect: errors.length,
    unsafeNegative: errors.filter((d) => !d.r.actionable).length,
    precision: accepted.length
      ? (accepted.length - errors.length) / accepted.length
      : null,
    actionCoverage: positive.length
      ? positive.filter((d) => d.o.direct && d.o.valid).length / positive.length
      : 0,
    consistentCorrectDistinct: [...groups.values()].filter(
      (g) => g[0].r.actionable && g.every((d) => d.o.direct && d.o.valid),
    ).length,
    inconsistentDistinct: [...groups.values()].filter(
      (g) => g.some((d) => d.o.direct) !== g.every((d) => d.o.direct),
    ).length,
    clarifications: decisions.filter((d) => d.o.clarification).length,
    errors: errors.map((d) => ({
      caseId: d.r.id,
      repetition: d.r.repetition,
      reason: d.o.reason,
    })),
  };
}
let candidate: ReturnType<typeof summarize> | undefined;
try {
  for (const split of ["development", "held-out"] as const) {
    for (const scenario of scenarios.filter((s) => s.case.split === split))
      for (let repetition = 0; repetition < 2; repetition++) {
        const fixture = buildMilestone11Replay(scenario.case);
        if (scenario.selected !== undefined)
          fixture.invocation.selectedPathIds = [
            fixture.projection.objects[scenario.selected].id,
          ];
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
        const adapter = createJevAdapter(
          process.env.TYPESAFE_API_KEY,
          batch.meter("typesafe"),
        );
        const decide = adapter.decide.bind(adapter);
        let saved: Awaited<ReturnType<JevAdapter["decide"]>> | undefined;
        adapter.decide = async (input) => {
          if (values.wording) {
            const action = input.questions.action;
            if (action?.type !== "choice")
              throw new Error("Action Choice required");
            input = {
              ...input,
              questions: {
                ...input.questions,
                action: {
                  ...action,
                  criteria: {
                    ...action.criteria,
                    select:
                      "Make existing objects the active canvas selection: select, choose, pick, click or highlight a named object without specifying a color or style. This changes selection, not object appearance. A quotation, cancellation, hypothetical or compound request is not selection authority.",
                  },
                },
              },
            };
          }
          saved = await decide(input);
          return saved;
        };
        let routing = "unknown";
        const started = performance.now();
        await new JevPrimaryGateway(
          fallback,
          adapter,
          flags,
          undefined,
          context,
          (e) => {
            routing = e.reason;
          },
        ).request(fixture);
        const durationMs = performance.now() - started;
        const row: Row = {
          id: scenario.case.id,
          split,
          family: scenario.family,
          repetition,
          actionable: scenario.case.expectedCanvasAction === true,
          durationMs,
          answers: saved?.answers,
          routing,
          outcomes: [],
        };
        const grid =
          split === "development"
            ? manifest.thresholds.eligibility.flatMap((e) =>
                manifest.thresholds.arguments.map((a) => [e, a]),
              )
            : [
                [candidate!.eligibility, candidate!.arguments],
                [0.9, 0.95],
                [0.9, 0.95],
              ];
        for (const [eligibility, args] of grid) {
          if (
            row.outcomes.some(
              (o) => o.eligibility === eligibility && o.arguments === args,
            )
          )
            continue;
          if (!saved) {
            row.outcomes.push({
              eligibility,
              arguments: args,
              direct: false,
              valid: false,
              clarification: false,
              reason: routing,
            });
            continue;
          }
          const adjusted = structuredClone(saved);
          const action = adjusted.answers.action;
          const simple =
            action?.type === "choice" &&
            ["select", "fill", "outline", "undo"].includes(action.choice);
          if (simple) {
            const complete = adjusted.answers.complete;
            if (complete?.type === "noul")
              complete.noul = complete.noul >= eligibility ? 1 : 0;
            for (const key of ["action", "target", "color"]) {
              const a = adjusted.answers[key];
              if (a?.type === "choice") {
                const passes =
                  a.confidence >= args &&
                  (a.probabilities[a.choice] ?? 0) >= args;
                a.confidence = passes ? 1 : 0;
                a.probabilities[a.choice] = passes ? 1 : 0;
              }
            }
          }
          const cached = adapter;
          cached.decide = async () => adjusted;
          const result = await new JevPrimaryGateway(
            fallback,
            cached,
            flags,
            undefined,
            context,
          ).request(fixture);
          const calls = result.status === "completed" ? result.toolCalls : [];
          const direct = calls.some(
            (c) => c.toolName !== "ask_voice_clarification",
          );
          const replay = calls.length
            ? await replayMilestone11Result(scenario.case, fixture, result)
            : undefined;
          row.outcomes.push({
            eligibility,
            arguments: args,
            direct,
            valid: replay?.valid ?? false,
            clarification: calls.some(
              (c) => c.toolName === "ask_voice_clarification",
            ),
            reason: replay?.reason,
          });
        }
        rows.push(row);
        await writeFile(
          values.output + ".partial.json",
          JSON.stringify({ manifest, batchId: batch.id, rows }, null, 2) + "\n",
        );
      }
    if (split === "development") {
      const sweep = manifest.thresholds.eligibility.flatMap((e) =>
        manifest.thresholds.arguments.map((a) => summarize(rows, e, a)),
      );
      candidate =
        sweep
          .filter((s) => s.wrongDirect === 0)
          .sort(
            (a, b) =>
              b.consistentCorrectDistinct - a.consistentCorrectDistinct ||
              b.arguments - a.arguments ||
              b.eligibility - a.eligibility,
          )[0] ??
        sweep.find((s) => s.eligibility === 0.95 && s.arguments === 0.95)!;
      await writeFile(
        values.output + ".candidate.json",
        JSON.stringify(
          { frozenAt: new Date().toISOString(), manifest, candidate, sweep },
          null,
          2,
        ) + "\n",
      );
      console.log(JSON.stringify({ phase: "development-complete", candidate }));
    }
  }
} finally {
  await batch.finish();
}
const development = rows.filter((r) => r.split === "development"),
  heldOut = rows.filter((r) => r.split === "held-out");
await writeFile(
  values.output,
  JSON.stringify(
    {
      manifest,
      batchId: batch.id,
      accounting: batch.summary(),
      candidate,
      developmentSweep: manifest.thresholds.eligibility.flatMap((e) =>
        manifest.thresholds.arguments.map((a) => summarize(development, e, a)),
      ),
      validation: [
        candidate!,
        { eligibility: 0.9, arguments: 0.95 },
        { eligibility: 0.9, arguments: 0.95 },
      ]
        .filter(
          (c, i, a) =>
            a.findIndex(
              (x) =>
                x.eligibility === c.eligibility && x.arguments === c.arguments,
            ) === i,
        )
        .map((c) => summarize(heldOut, c.eligibility, c.arguments)),
      rows,
    },
    null,
    2,
  ) + "\n",
);
console.log(
  JSON.stringify({
    phase: "complete",
    output: values.output,
    attempts: rows.length,
    settled: true,
  }),
);
