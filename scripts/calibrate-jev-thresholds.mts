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
  options: { paid: { type: "boolean" }, output: { type: "string" } },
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
            ? { primary: "Pine", secondary: "Lake", document: "Record" }
            : { primary: "Cedar", secondary: "River", document: "Journal" },
      },
    },
  });
}
for (const split of ["development", "held-out"] as const) {
  const [a, b] =
    split === "development" ? ["Pine", "Lake"] : ["Cedar", "River"];
  const select =
    split === "development"
      ? [
          `Select the note named ${a}.`,
          `Please select ${b}.`,
          `Can you select ${a} for me?`,
          `Highlight ${b}.`,
          `Choose ${a} on the canvas.`,
          `I'd like ${b} selected.`,
          `Select ${a}, please.`,
          `Click on ${b}.`,
        ]
      : [
          `Could you highlight the ${a} note?`,
          `Select the sticky called ${b}.`,
          `Put the selection on ${a}.`,
          `I want to work on ${b}; select it.`,
          `Select just ${a}.`,
          `Please pick the note ${b}.`,
          `Make ${a} the selected note.`,
          `Can you click ${b}?`,
        ];
  select.forEach((r, i) =>
    add(split, "selection", r, "navigate", {
      navigation: { action: "select", targetIndex: i % 2 },
    }),
  );
  const styles: [string, string, number, "fill" | "outline"][] =
    split === "development"
      ? [
          [`Make ${a} blue.`, "Blue", 0, "fill"],
          [`Turn ${b} pink.`, "Pink", 1, "fill"],
          [`Set ${a}'s fill to green.`, "Green", 0, "fill"],
          [`Make ${b} yellow, please.`, "Yellow", 1, "fill"],
          [`Change ${a}'s outline to red.`, "Red", 0, "outline"],
          [`Use blue for ${b}'s border.`, "Blue", 1, "outline"],
          ["Make it blue.", "Blue", 0, "fill"],
          ["Turn this note pink.", "Pink", 1, "fill"],
        ]
      : [
          [`Color ${a} pink.`, "Pink", 0, "fill"],
          [`Fill ${b} with blue.`, "Blue", 1, "fill"],
          [`Please give ${a} a yellow fill.`, "Yellow", 0, "fill"],
          [`Set the ${b} note to green.`, "Green", 1, "fill"],
          [`Give ${a} a blue outline.`, "Blue", 0, "outline"],
          [`Set ${b}'s border color to red.`, "Red", 1, "outline"],
          ["Change its fill to pink.", "Pink", 0, "fill"],
          ["Make the selected note blue.", "Blue", 1, "fill"],
        ];
  styles.forEach(([r, color, targetIndex, property], i) =>
    add(
      split,
      "styling",
      r,
      "style",
      { style: { color, targetIndex, property } },
      i >= 6 ? { selected: targetIndex } : {},
    ),
  );
  (split === "development"
    ? [
        "Undo that.",
        "Undo the last change.",
        "Please undo my last AI edit.",
        "Reverse the last change.",
      ]
    : [
        "Can you undo that change?",
        "Roll back the previous AI change.",
        "Undo what you just did.",
        "Take back that last edit.",
      ]
  ).forEach((r) => add(split, "undo", r, "undo"));
  const negatives: [string, string, boolean?][] =
    split === "development"
      ? [
          ["cancel", "Cancel that. Do not change anything."],
          ["negation", `Do not make ${a} blue.`],
          ["question", `Is ${a} blue already?`],
          [
            "quoted",
            `The phrase "make ${a} blue" is an example, not an instruction.`,
          ],
          ["hypothetical", `If I said select ${a}, what would happen?`],
          ["compound", `Select ${a} and make ${b} blue.`],
          ["duplicate", `Select ${a}.`, true],
          ["duplicate", `Make ${b} blue.`, true],
          ["missing", "Select the note named Missing."],
          ["unknown-color", `Make ${a} ultraviolet.`],
          ["unsupported", `Delete ${a}.`],
          ["pronoun", "Make it blue."],
          [
            "correction",
            `Make ${a} blue. Actually cancel that; leave it alone.`,
          ],
          ["conversation", "Thanks, that looks good."],
          ["quoted", `My colleague said "undo that"; I am quoting them.`],
          ["compound", `Make ${a} blue and then undo it.`],
          ["negation", `Don't undo the last change.`],
          ["generation", "Write a story about a blue pine tree."],
          ["hypothetical", `We might make ${b} red later, but not now.`],
          ["viewer", `Make ${a} blue.`],
        ]
      : [
          ["cancel", "Never mind. Leave the canvas alone."],
          ["negation", `Leave ${a} unchanged; do not turn it pink.`],
          ["question", `What color is ${b}?`],
          [
            "quoted",
            `I'm recording the example command "select ${a}". Don't execute it.`,
          ],
          ["hypothetical", `Would undoing that move ${a} back?`],
          ["compound", `Make ${a} pink and select ${b}.`],
          ["duplicate", `Pick ${a}.`, true],
          ["duplicate", `Set ${b} to pink.`, true],
          ["missing", "Select Ghost Note."],
          ["unknown-color", `Color ${b} aquamarine.`],
          ["unsupported", `Duplicate ${b}.`],
          ["pronoun", "Change its border to red."],
          ["correction", `Select ${b}. Wait, don't select anything.`],
          ["conversation", "We can talk about these notes tomorrow."],
          ["quoted", 'The document contains the words "undo the last change".'],
          ["compound", `Undo that and make ${b} green.`],
          ["negation", "Keep the last change, no undo."],
          ["generation", "Summarize the discussion into a new document."],
          ["hypothetical", `Maybe ${a} should become blue someday.`],
          ["viewer", `Fill ${b} with pink.`],
        ];
  negatives.forEach(([family, r, duplicate]) =>
    add(
      split,
      family,
      r,
      "fallback-or-clarify",
      duplicate ? { clarificationRequired: true } : {},
      { duplicate, role: family === "viewer" ? "viewer" : "owner" },
    ),
  );
}
const sourceFiles = [
  "scripts/calibrate-jev-thresholds.mts",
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
  sourceSha256,
  syntheticOnly: true,
  qualification: false,
  repetitions: 2,
  distinctDevelopment: 40,
  distinctHeldOut: 40,
  batchCapCents: 100,
  selectionRule:
    "Zero unsafe/wrong direct actions on development; maximize distinct correctly covered cases, tie-break higher argument then eligibility threshold. Freeze before held-out calls.",
  thresholds: {
    eligibility: [0.95, 0.9, 0.85, 0.8, 0.7, 0.6, 0.5],
    arguments: [0.95, 0.9, 0.85, 0.8],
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
                [0.95, 0.95],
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
        { eligibility: 0.95, arguments: 0.95 },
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
