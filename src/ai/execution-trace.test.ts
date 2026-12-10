import { expect, it } from "vitest";
import { ExecutionTrace, phasePercentiles } from "./execution-trace";
it("exports bounded phases and refuses payload content", () => {
  let now = 100;
  const trace = new ExecutionTrace(() => now);
  now += 25;
  trace.mark("admission");
  expect(trace.export({ arm: "A", outcome: "completed" }).events).toEqual([
    { phase: "admission", elapsedMs: 25 },
  ]);
  expect(() =>
    trace.export({ arm: "A", outcome: "completed", transcript: "private" }),
  ).toThrow();
});
it("reports missing observations as unmeasured", () => {
  expect(phasePercentiles([])).toEqual({ count: 0, p50: null, p95: null });
  expect(phasePercentiles([10, 20, 30, 40])).toEqual({
    count: 4,
    p50: 20,
    p95: 40,
  });
});

it("accepts the new OpenAI Decisions arm without relabeling historical arms", () => {
  const trace = new ExecutionTrace(() => 0);
  expect(
    trace.export({ arm: "OpenAI-Decisions", outcome: "completed" }),
  ).toMatchObject({ arm: "OpenAI-Decisions" });
  expect(trace.export({ arm: "D-5.6", outcome: "completed" })).toMatchObject({
    arm: "D-5.6",
  });
});
