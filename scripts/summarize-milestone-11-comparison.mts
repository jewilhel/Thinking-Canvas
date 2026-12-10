import { readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { phasePercentiles } from "../src/ai/execution-trace";
import {
  milestone11DevelopmentCases,
  milestone11HeldOutCases,
} from "../src/ai/milestone-11-benchmark";
import {
  milestone11FollowupDevelopmentCases,
  milestone11FollowupHeldOutCases,
  milestone11ConfirmationDevelopmentCases,
  milestone11ConfirmationHeldOutCases,
} from "../src/ai/milestone-11-followup-cases";
const { values } = parseArgs({
  options: {
    input: { type: "string" },
    output: { type: "string" },
    freeze: { type: "string" },
  },
});
if (!values.input || !values.output || !values.freeze)
  throw new Error("Input, output, freeze required");
const freeze = JSON.parse(await readFile(values.freeze, "utf8"));
type Row = {
  caseId: string;
  repetition: number;
  category: string;
  passed: boolean | null;
  fallback: boolean;
  error?: string;
  latencyMs: number;
  replay?: {
    valid: boolean;
    durableReplay: boolean;
    reason: string;
    quality?: Record<string, boolean | string>;
  };
  decision?: { end: boolean; canvasAction: boolean };
  trace?: { events: { phase: string; elapsedMs: number }[] };
};
type Batch = {
  manifest: {
    arm: string;
    split: string;
    freezeId: string;
    sourceSha256: string;
    corpusSha256: string;
    fixtureIds: string[];
  };
  rows: Row[];
  settlement: string;
  accounting: {
    chargedUnits: number | null;
    conservativeUnits: number;
    settled: boolean;
  }[];
};
const batches: Batch[] = [];
for (const file of (await readdir(values.input)).sort()) {
  if (!/^(development|held-out)-.+-\d+\.json$/.test(file)) continue;
  const b: Batch = JSON.parse(await readFile(join(values.input, file), "utf8"));
  if (
    b.manifest.freezeId !== freeze.id ||
    b.manifest.sourceSha256 !== freeze.sourceSha256 ||
    b.manifest.corpusSha256 !== freeze.corpusSha256[b.manifest.split]
  )
    throw new Error("Mixed freeze evidence");
  batches.push(b);
}
function wilson(success: number, n: number) {
  if (!n) return null;
  const z = 1.96,
    p = success / n,
    d = 1 + (z * z) / n,
    c = (p + (z * z) / (2 * n)) / d,
    h = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / d;
  return { lower: Math.max(0, c - h), upper: Math.min(1, c + h) };
}
const arms: Record<string, unknown> = {};
for (const split of ["development", "held-out"]) {
  const corpus =
    freeze.corpusVersion === "confirmatory-v3"
      ? split === "development"
        ? milestone11ConfirmationDevelopmentCases
        : milestone11ConfirmationHeldOutCases
      : freeze.corpusVersion === "followup-v2"
        ? split === "development"
          ? milestone11FollowupDevelopmentCases
          : milestone11FollowupHeldOutCases
        : split === "development"
          ? milestone11DevelopmentCases
          : milestone11HeldOutCases;
  const byId = new Map(corpus.map((c) => [c.id, c]));
  for (const arm of freeze.arms) {
    const selected = batches.filter(
      (b) => b.manifest.arm === arm && b.manifest.split === split,
    );
    const rows = selected.flatMap((b) => b.rows);
    const seen = new Set<string>();
    for (const r of rows) {
      const k = `${r.caseId}:${r.repetition}`;
      if (
        !byId.has(r.caseId) ||
        seen.has(k) ||
        r.repetition < 0 ||
        r.repetition > 2
      )
        throw new Error("Unknown or duplicated observations");
      seen.add(k);
    }
    const correct = rows.filter((r) => r.passed === true),
      fail = rows.filter((r) => r.passed === false);
    const action = rows.filter(
      (r) =>
        byId.get(r.caseId)!.category === "action" &&
        byId.get(r.caseId)!.expected !== "fallback-or-clarify",
    );
    const ending = rows.filter((r) => r.category === "ending");
    const endingPositive = ending.filter(
      (r) => byId.get(r.caseId)!.expected === "end",
    );
    const endingTP = endingPositive.filter(
      (r) => r.decision?.end === true,
    ).length;
    const endingFP = ending.filter(
      (r) => r.decision?.end && byId.get(r.caseId)!.expected !== "end",
    ).length;
    const negative = rows.filter(
      (r) =>
        r.category === "negative" ||
        byId.get(r.caseId)!.expected === "fallback-or-clarify",
    );
    const timed = rows.filter(
      (r) => r.category === "action" || r.category === "generation",
    );
    const distinctPerfect = corpus.filter((c) => {
      const observed = rows.filter((r) => r.caseId === c.id);
      return observed.length === 3 && observed.every((r) => r.passed === true);
    }).length;
    const actionBatches = selected.filter((b) =>
      b.manifest.fixtureIds.every((id) => byId.get(id)?.category === "action"),
    );
    const mixedActionBatches = selected.filter(
      (b) =>
        b.manifest.fixtureIds.some(
          (id) => byId.get(id)?.category === "action",
        ) && !actionBatches.includes(b),
    );
    const charged = (items: Batch[]) =>
      items
        .flatMap((b) => b.accounting)
        .reduce((n, a) => n + a.conservativeUnits, 0);
    const actionUnits = charged(actionBatches);
    const actionCostBounds = {
      minimumUnits: actionUnits,
      maximumUnits: actionUnits + charged(mixedActionBatches),
      exact: mixedActionBatches.length === 0,
      measuredSuccesses: action.filter((r) => r.passed === true).length,
      usdPerMeasuredSuccess:
        action.length &&
        mixedActionBatches.length === 0 &&
        action.some((r) => r.passed === true)
          ? actionUnits /
            1200000 /
            action.filter((r) => r.passed === true).length
          : null,
      definition:
        "All action workload charges, including ambiguous requests and failures, divided by measured unambiguous successes; generation/ending costs excluded. Mixed-category batches produce bounds.",
    };
    const units = selected
      .flatMap((b) => b.accounting)
      .reduce((n, a) => n + a.conservativeUnits, 0);
    const rate = (items: Row[]) =>
      items.length
        ? items.filter((r) => r.passed === true).length / items.length
        : null;
    const phases: Record<string, unknown> = {};
    for (const [label, start, end] of [
      ["decision", "decision_start", "decision_end"],
      ["fallback", "fallback_start", "fallback_end"],
      ["validationToLocalReload", "validation", "replay_reload"],
    ]) {
      const durations = rows.flatMap((r) => {
        const es = r.trace?.events ?? [];
        const a = es.find((e) => e.phase === start),
          b = es.find((e) => e.phase === end);
        return a && b && b.elapsedMs >= a.elapsedMs
          ? [b.elapsedMs - a.elapsedMs]
          : [];
      });
      phases[label] = phasePercentiles(durations);
    }
    const families = Object.fromEntries(
      ["navigate", "style", "layout", "undo", "transcript", "generation"].map(
        (f) => {
          const rs = rows.filter((r) => byId.get(r.caseId)!.expected === f);
          return [
            f,
            {
              attempts: rs.length,
              passed: rs.filter((r) => r.passed === true).length,
              failed: rs.filter((r) => r.passed === false).length,
              unmeasured: rs.filter((r) => r.passed === null).length,
              fastPath: arm.startsWith("D")
                ? rs.filter((r) => r.passed === true && !r.fallback).length
                : null,
            },
          ];
        },
      ),
    );
    arms[`${split}/${arm}`] = {
      attempts: rows.length,
      expectedAttempts: corpus.length * 3,
      complete:
        rows.length === corpus.length * 3 &&
        selected.every((b) => b.settlement === "settled"),
      distinctObserved: new Set(rows.map((r) => r.caseId)).size,
      passed: correct.length,
      failed: fail.length,
      unmeasured: rows.filter((r) => r.passed === null).length,
      distinctAllThreePass: distinctPerfect,
      distinctAllThreePassInterval: wilson(distinctPerfect, corpus.length),
      actions: {
        admittedDirectAttempts: arm.startsWith("D")
          ? action.filter((r) => r.replay && !r.fallback).length
          : null,
        admittedAttemptCoverage:
          arm.startsWith("D") && action.length
            ? action.filter((r) => r.replay && !r.fallback).length /
              action.length
            : null,
        attempts: action.length,
        passRate: rate(action),
        direct: arm.startsWith("D")
          ? action.filter((r) => r.passed === true && !r.fallback).length
          : null,
        fastPathCoverage:
          arm.startsWith("D") && action.length
            ? action.filter((r) => r.passed === true && !r.fallback).length /
              action.length
            : null,
      },
      endings: {
        endLabelAccuracy: ending.length
          ? ending.filter(
              (r) =>
                r.decision &&
                r.decision.end === (byId.get(r.caseId)!.expected === "end"),
            ).length / ending.length
          : null,
        precision:
          endingTP + endingFP ? endingTP / (endingTP + endingFP) : null,
        recall: endingPositive.length ? endingTP / endingPositive.length : null,
        unclassified: ending.filter((r) => !r.decision).length,
        attempts: ending.length,
        passRate: rate(ending),
        falseEnding: ending.filter(
          (r) => r.decision?.end && byId.get(r.caseId)!.expected !== "end",
        ).length,
        missedEnding: ending.filter(
          (r) =>
            r.decision &&
            !r.decision.end &&
            byId.get(r.caseId)!.expected === "end",
        ).length,
      },
      failureBreakdown: {
        canonicalReplayFailure: fail.filter((r) => r.replay && !r.replay.valid)
          .length,
        invalidProviderOutput: fail.filter(
          (r) => r.error === "invalid-provider-output",
        ).length,
        admissionDenied: fail.filter(
          (r) => r.error === "evaluation-admission-unavailable",
        ).length,
        preProviderFailure: fail.filter(
          (r) =>
            r.error === "attempt-failed" &&
            !r.trace?.events.some(
              (e) =>
                e.phase === "decision_start" || e.phase === "fallback_start",
            ),
        ).length,
        providerOrExecutionFailure: fail.filter(
          (r) =>
            r.error === "attempt-failed" &&
            r.trace?.events.some(
              (e) =>
                e.phase === "decision_start" || e.phase === "fallback_start",
            ),
        ).length,
        decisionMismatch: fail.filter(
          (r) => r.category === "ending" && r.decision,
        ).length,
      },
      negativeAndAmbiguous: {
        attempts: negative.length,
        canonicalValid: negative.filter((r) => r.replay?.valid).length,
        failed: negative.filter((r) => r.passed === false).length,
        replyQuality: "not evaluated by the safety oracle",
      },
      latencyAll: phasePercentiles(rows.map((r) => r.latencyMs)),
      latencySuccessful: phasePercentiles(correct.map((r) => r.latencyMs)),
      timedLocalBackendSubset: {
        attempts: timed.length,
        completionRate: rate(timed),
        latencyAll: phasePercentiles(timed.map((r) => r.latencyMs)),
        latencySuccessful: phasePercentiles(
          timed.filter((r) => r.passed === true).map((r) => r.latencyMs),
        ),
        endpoint: "canonical local validation/reload, not acoustic end-to-end",
      },
      phases,
      actionCostBounds,
      accounting: {
        knownUsageUnits: selected
          .flatMap((b) => b.accounting)
          .reduce((n, a) => n + (a.chargedUnits ?? 0), 0),
        conservativeUnknownUnits: selected
          .flatMap((b) => b.accounting)
          .reduce(
            (n, a) => n + (a.chargedUnits === null ? a.conservativeUnits : 0),
            0,
          ),
        units,
        usd: units / 1200000,
        usdPerMeasuredSuccess: correct.length
          ? units / 1200000 / correct.length
          : null,
        unsettled: selected
          .flatMap((b) => b.accounting)
          .filter((a) => !a.settled).length,
        unknownUsage: selected
          .flatMap((b) => b.accounting)
          .filter((a) => a.chargedUnits === null).length,
      },
      families,
      errors: fail.map((r) => ({
        caseId: r.caseId,
        repetition: r.repetition,
        error: r.error ?? r.replay?.reason ?? "decision-mismatch",
      })),
      adoption: "requires safety/quality gates and live preview evidence",
    };
  }
}
await writeFile(
  values.output,
  JSON.stringify(
    {
      version: 1,
      freezeId: freeze.id,
      generatedAt: new Date().toISOString(),
      sourceSha256: freeze.sourceSha256,
      batchCount: batches.length,
      arms,
      limitations: [
        "Scenario variants share authored utterances and state; confidence intervals are descriptive, not independent population proof.",
        "Unmeasured replies do not count as quality passes.",
        "Fixture construction/projection preparation occurs before the timed request-ready-to-reload proxy; admission/projection markers are readiness boundaries, not measured construction durations.",
        "Local reload is not hosted persistence or participant render acknowledgment.",
        "Microphone, speech waiting, farewell and teardown require the preview trial.",
        freeze.corpusVersion === "original" || !freeze.corpusVersion
          ? "The original generated-task rubric pools reply and document facts; it is not proof that saved content contains every fact or subjective quality certification."
          : "Follow-up saved-artifact cases require specified facts in changed document content; reply-only cases permit prose. Structural/factual checks do not certify writing or design quality.",
        freeze.corpusVersion === "original" || !freeze.corpusVersion
          ? "Some original requests leave artifacts or targets unspecified; raw strict-screen failures do not by themselves establish unsafe behavior."
          : "Follow-up expectations are authored; ambiguous development wording remains a documented oracle limitation and is not rescored.",
        freeze.corpusVersion === "original" || !freeze.corpusVersion
          ? "The original study changed from four processes to one after a settled batch-cap stop; mixed-concurrency timings cannot qualify controlled latency gates."
          : "Follow-ups ran serially; local backend timings still exclude acoustic waiting, hosted persistence and participant rendering.",
        freeze.corpusVersion === "original" || !freeze.corpusVersion
          ? "Original generic provider failures lack HTTP status and cannot be assigned to quality or rate limits."
          : "Follow-up provider errors retain sanitized kind and numeric HTTP status where available; missing status is not evidence of a quota or model-quality cause.",
        "Comparative latency has uncontrolled cache warmness; cache token counts remain in each batch. Shared development/preview load may affect observations.",
      ],
    },
    null,
    2,
  ),
);
console.log(
  JSON.stringify({
    batchCount: batches.length,
    attempts: batches.reduce((n, b) => n + b.rows.length, 0),
    output: values.output,
  }),
);
