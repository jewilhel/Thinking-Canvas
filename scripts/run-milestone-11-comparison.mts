import { spawn } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { join } from "node:path";
import { z } from "zod";
const { values } = parseArgs({
  options: {
    freeze: { type: "string" },
    output: { type: "string" },
    concurrency: { type: "string", default: "4" },
    resume: { type: "boolean", default: false },
  },
});
if (
  !values.freeze ||
  !values.output ||
  process.env.THINKING_CANVAS_PAID_EVALUATION_APPROVED !== "true"
)
  throw new Error(
    "Frozen configuration, output and approved paid evaluation required",
  );
const concurrency = z.coerce
  .number()
  .int()
  .min(1)
  .max(4)
  .parse(values.concurrency);
const freeze = JSON.parse(await readFile(values.freeze, "utf8"));
const jobs: { arm: string; split: string; offset: number; output: string }[] =
  [];
// Reproducible interleaving; each process owns independent synthetic Yjs state.
let seed = 11012026;
function shuffled<T>(items: T[]) {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const j = seed % (i + 1);
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}
for (const [split, count] of [
  ["development", freeze.caseCounts.development],
  ["held-out", freeze.caseCounts["held-out"]],
] as const)
  for (let offset = 0; offset < count; offset += freeze.batchCases)
    for (const arm of shuffled<string>(freeze.arms))
      jobs.push({
        arm,
        split,
        offset,
        output: join(values.output, `${split}-${arm}-${offset}.json`),
      });
await mkdir(values.output, { recursive: true });
const outcomes: {
  job: (typeof jobs)[number];
  state: string;
  attempted?: number;
  failed?: number;
}[] = [];
let cursor = 0,
  stopped = false;
async function run(job: (typeof jobs)[number]) {
  if (values.resume) {
    try {
      const data = JSON.parse(await readFile(job.output, "utf8"));
      if (
        data.manifest.freezeId === freeze.id &&
        data.manifest.sourceSha256 === freeze.sourceSha256 &&
        data.settlement === "settled" &&
        data.rows.length === freeze.batchCases * freeze.repetitions
      )
        return {
          job,
          state: "retained",
          attempted: data.rows.length,
          failed: data.summary.failed,
        };
      throw new Error(
        "Existing output is incomplete or belongs to another freeze",
      );
    } catch (error) {
      if (!(
        error &&
        typeof error === "object" &&
        "code" in error &&
        error.code === "ENOENT"
      ))
        throw error;
    }
  }
  const code = await new Promise<number | null>((resolve) => {
    const child = spawn(
      process.execPath,
      [
        "--env-file=.env.local",
        "--conditions=react-server",
        "--import",
        "tsx",
        "scripts/evaluate-milestone-11.mts",
        "--arm",
        job.arm,
        "--split",
        job.split,
        "--offset",
        String(job.offset),
        "--limit",
        String(freeze.batchCases),
        "--repetitions",
        String(freeze.repetitions),
        "--corpus",
        freeze.corpusVersion ?? "original",
        "--freeze",
        values.freeze!,
        "--paid",
        "--output",
        job.output,
      ],
      { stdio: ["ignore", "pipe", "pipe"], env: process.env },
    );
    // Provider errors may contain content. Only the exit code is exported here.
    child.stdout.resume();
    child.stderr.resume();
    child.on("error", () => resolve(-1));
    child.on("close", resolve);
  });
  if (code !== 0) {
    stopped = true;
    return { job, state: "process-failed" };
  }
  const data = JSON.parse(await readFile(job.output, "utf8"));
  if (data.settlement !== "settled") stopped = true;
  if (
    data.rows.some(
      (r: { error?: string }) => r.error === "evaluation-admission-unavailable",
    )
  )
    stopped = true;
  return {
    job,
    state: data.settlement,
    attempted: data.summary.attempted,
    failed: data.summary.failed,
  };
}
async function worker() {
  while (!stopped && cursor < jobs.length) {
    const job = jobs[cursor++];
    try {
      const outcome = await run(job);
      outcomes.push(outcome);
      console.log(
        JSON.stringify({
          completed: outcomes.length,
          total: jobs.length,
          ...outcome,
        }),
      );
    } catch {
      stopped = true;
      outcomes.push({ job, state: "runner-failed" });
    }
  }
}
await Promise.all(Array.from({ length: concurrency }, worker));
await writeFile(
  join(values.output, "run.json"),
  JSON.stringify(
    {
      version: 1,
      freezeId: freeze.id,
      sourceSha256: freeze.sourceSha256,
      orderSeed: 11012026,
      concurrency,
      startedJobs: cursor,
      totalJobs: jobs.length,
      stopped,
      finishedAt: new Date().toISOString(),
      outcomes,
      unstarted: jobs.slice(cursor),
    },
    null,
    2,
  ),
);
if (stopped) process.exitCode = 1;
