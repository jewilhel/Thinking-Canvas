import { readFile, writeFile } from "node:fs/promises";
const path = process.argv[2];
if (!path) throw new Error("Calibration evidence path required");
type Outcome = {
  eligibility: number;
  arguments: number;
  direct: boolean;
  valid: boolean;
  clarification: boolean;
};
type Row = {
  id: string;
  split: string;
  family: string;
  actionable: boolean;
  durationMs: number;
  routing: string;
  outcomes: Outcome[];
};
type Summary = {
  eligibility: number;
  arguments: number;
  direct: number;
  wrongDirect: number;
  correctDirect: number;
  consistentCorrectDistinct: number;
  inconsistentDistinct: number;
};
const evidence = JSON.parse(await readFile(path, "utf8")) as {
  rows: Row[];
  candidate: Summary;
  developmentSweep: Summary[];
  validation: Summary[];
  accounting: { conservativeUnits: number; settled: boolean }[];
};
if (evidence.rows.length !== 160 || evidence.accounting.some((a) => !a.settled))
  throw new Error("Incomplete or unsettled calibration");
const parity = evidence.rows.every(
  (r) =>
    (r.routing === "direct_action") ===
    r.outcomes.find((o) => o.eligibility === 0.95 && o.arguments === 0.95)
      ?.direct,
);
if (!parity)
  throw new Error("Cached sweep does not reproduce unchanged gateway baseline");
const candidate = evidence.candidate;
const families = ["selection", "styling", "undo"].map((family) => {
  const rows = evidence.rows.filter(
    (r) => r.split === "held-out" && r.family === family,
  );
  return {
    family,
    attempts: rows.length,
    validatedCandidate: rows.filter((r) =>
      r.outcomes.some(
        (o) =>
          o.eligibility === candidate.eligibility &&
          o.arguments === candidate.arguments &&
          o.direct &&
          o.valid,
      ),
    ).length,
    currentPreview: rows.filter((r) =>
      r.outcomes.some(
        (o) =>
          o.eligibility === 0.9 && o.arguments === 0.95 && o.direct && o.valid,
      ),
    ).length,
  };
});
const noAnswer = evidence.rows
  .filter((r) => ["invalid_decision", "deadline"].includes(r.routing))
  .map((r) => ({ caseId: r.id, split: r.split, reason: r.routing }));
const durations = evidence.rows.map((r) => r.durationMs).sort((a, b) => a - b);
const summary = {
  cachedBaselineParity: true,
  distinctCases: 80,
  attempts: 160,
  heldOutFamilies: families,
  candidate,
  validation: evidence.validation,
  rejectedOrTimedOut: noAnswer,
  conservativeUnits: evidence.accounting.reduce(
    (s, a) => s + a.conservativeUnits,
    0,
  ),
  localMeteredDurationMs: {
    p50: durations[Math.ceil(durations.length * 0.5) - 1],
    p95: durations[Math.ceil(durations.length * 0.95) - 1],
  },
  decision:
    "Retain current preview eligibility 0.90 / arguments 0.95. Candidate 0.90 / 0.85 is exploratory: modest validation gain and insufficient distinct accepted cases for production reliability. No held-out retuning or runtime threshold change.",
};
await writeFile(
  path + ".summary.json",
  JSON.stringify(summary, null, 2) + "\n",
);
const table = evidence.validation
  .map(
    (s) =>
      `| ${s.eligibility * 100}% | ${s.arguments * 100}% | ${s.correctDirect}/40 | ${s.wrongDirect} | ${s.consistentCorrectDistinct}/20 |`,
  )
  .join("\n");
const matrix = [0.95, 0.9, 0.85, 0.8, 0.7, 0.6, 0.5]
  .map(
    (e) =>
      `| ${e * 100}% | ${[0.95, 0.9, 0.85, 0.8]
        .map((a) => {
          const s = evidence.developmentSweep.find(
            (s) => s.eligibility === e && s.arguments === a,
          )!;
          return `${s.correctDirect}/40 (${s.wrongDirect} wrong)`;
        })
        .join(" | ")} |`,
  )
  .join("\n");
await writeFile(
  "docs/implementation/milestone-11-threshold-calibration-2026-10-05.md",
  `# Jev threshold calibration — October 5, 2026

Completed development calibration and separate validation; production reliability remains unqualified. Retain the current preview's **90% eligibility / 95% action-and-argument** thresholds. The frozen development candidate, 90% / 85%, passed this bounded validation with a small coverage improvement, but does not yet justify lowering live argument certainty.

## Design and scoring

Before inference, freeze 40 development cases and 40 fresh validation cases, with two provider repetitions per case. Each split contains 20 actionable cases (eight selection, eight styling, four undo) and 20 cases that must not mutate: cancellation, negation, questions, quoted speech, hypotheticals, compound requests, duplicate names, missing names, unsupported colors/actions, unresolved pronouns, corrections, conversation, generation and viewers. Synthetic boards contain 20 or 200 objects, including off-screen candidates. Pronoun positives explicitly have a selected target. Cases use fresh timestamped caption deltas plus prior completed context.

Sweep seven eligibility thresholds and four shared action/target/color confidence and selected-probability thresholds using each raw answer once. Other gates and the 95% ambiguity/clarification threshold remain fixed. Cached answers pass through the existing gateway and canonical local Yjs replay. Positive actions must match the labeled action, target and style, including serialized/reloaded effects. Negative cases must produce no direct action. Fallback is safe escalation, not a successfully completed task. No Luna provider calls or hosted canvas effects occurred.

Select a candidate using only development results: zero wrong direct actions, then maximize distinct actionable cases correct in both repetitions; ties favor higher argument and eligibility thresholds. Save the candidate before collecting validation answers. Only the candidate and two predeclared baselines are tested on validation; do not retune using validation outcomes. All 160 unchanged-threshold cached replays match original direct-action routing, which verifies the local sweep's baseline parity.

## Reserved validation results

Each setting below was evaluated against 40 actionable attempts and 40 negative attempts. Repetitions are clustered; there are only 20 distinct actionable cases in this split.

| Eligibility | Action/argument certainty | Correct direct actions | Wrong direct actions, all 80 attempts | Distinct actionable cases direct and correct twice |
| --- | --- | --- | --- | --- |
${table}

The candidate improves action coverage from 47.5% to 52.5% relative to the current preview. Its two extra actions come from one repetition each of two selection phrasings with target scores around 93–94%. Styling and undo gain nothing from the lower argument gate on validation. All 40 negative attempts defer without direct action at each evaluated setting. Zero observed errors is not proof of 98% population accuracy: the candidate accepts only 12 distinct actionable cases at least once, nine consistently. Five provider attempts yielded no usable answer (four rejected decisions, one timeout), including positive undo/style cases; retain them in attempted-request denominators. No retry was hidden or substituted.

| Family | Validation attempts | Candidate correct direct | Current preview correct direct |
| --- | --- | --- | --- |
${families.map((f) => `| ${f.family} | ${f.attempts} | ${f.validatedCandidate} | ${f.currentPreview} |`).join("\n")}

## Development sweep

Cells show correct direct actions out of 40 actionable attempts, with wrong direct actions across all 80 attempts in parentheses. Twenty distinct negative cases are present in addition to the twenty actionable cases.

| Eligibility | Arguments 95% | Arguments 90% | Arguments 85% | Arguments 80% |
| --- | --- | --- | --- | --- |
${matrix}

Going below 90% eligibility brought no additional development fast paths. The selected 85% argument candidate had 31 correct direct actions, zero wrong direct actions and 15 distinct cases correct twice; the current preview had 26 correct direct actions and 12 distinct cases correct twice. The validation coverage drop emphasizes wording sensitivity and why development results alone should not select production settings.

## Timing, accounting and limits

160 synthetic attempts; one settled batch, 58,501 conservative units, about $0.04875 rounded to five ledger cents, within its $1 cap. Local metered p50 ${Math.round(summary.localMeteredDurationMs.p50)} ms / p95 ${Math.round(summary.localMeteredDurationMs.p95)} ms include evaluation admission and settlement. These are not acoustic-to-screen, hosted execution or end-to-end fallback timing. Read-only ledger after settlement: 64 cents spent, zero reserved, $19.36 remaining of the shared October 5 allowance; other charges include participant voice trials.

The balanced authored corpus is not a random sample of user traffic. Word variants and repetitions do not create independent population evidence. Cases here are newly reserved for this calibration, not replacements for the historical frozen qualification suite. No threshold or model prompt changed during inference; no provider adoption, production deployment, merge or milestone closure follows. Pre-closeout key rotation remains outstanding.

Next evidence should broaden independently labeled real voice-shaped requests and context transitions, focus on selection wording and rejected provider responses, and confirm family-specific settings on a newly reserved set. Keep this set as validation evidence; do not silently recycle it for tuning.

[Raw scores and sweep](evidence/milestone-11/threshold-calibration-m11-11-2026-10-05.json), [pre-inference corpus/source freeze](evidence/milestone-11/threshold-calibration-m11-11-2026-10-05.json.manifest.json), [candidate frozen before validation](evidence/milestone-11/threshold-calibration-m11-11-2026-10-05.json.candidate.json), [summary](evidence/milestone-11/threshold-calibration-m11-11-2026-10-05.json.summary.json).

Current [TypeSafe confidence guidance](https://docs.typesafe.ai/confidence) supports validating thresholds against domain outcomes rather than equating distribution confidence with workflow correctness.\n`,
);
console.log(JSON.stringify(summary));
