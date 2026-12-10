import { expect, it } from "vitest";
import { LiveHandoffTiming } from "./live-handoff-timing";

it("shows handoff/execution overlap with audio packets on one clock without inferring playback", () => {
  let now = 100;
  const timing = new LiveHandoffTiming(() => now);
  timing.audio("input", true);
  now = 300;
  timing.audio("input", true);
  now = 400;
  timing.mark("input_caption_arrival");
  now = 500;
  timing.audio("output", true);
  now = 600;
  timing.mark("handoff_received", "private opaque identifier");
  for (now = 700; now < 1700; now += 200) timing.audio("output", true);
  now = 1600;
  timing.mark("execution_started", "private opaque identifier");
  now = 1700;
  timing.audio("output", true);
  now = 1800;
  timing.mark("result_queued", "private opaque identifier");
  const record = timing.export();
  expect(record.clock).toBe("supervisor_monotonic");
  expect(record.events).toContainEqual({
    phase: "input_audio_activity",
    elapsedMs: 0,
    lastActivityElapsedMs: 200,
  });
  expect(record.events).toContainEqual({
    phase: "output_audio_activity",
    elapsedMs: 400,
    lastActivityElapsedMs: 1600,
  });
  expect(record.events.filter((e) => e.handoffIndex)).toEqual([
    { phase: "handoff_received", elapsedMs: 500, handoffIndex: 1 },
    { phase: "execution_started", elapsedMs: 1500, handoffIndex: 1 },
    { phase: "result_queued", elapsedMs: 1700, handoffIndex: 1 },
  ]);
  expect(JSON.stringify(record)).not.toContain("private opaque identifier");
  expect(record.limits.join(" ")).toContain(
    "not actual acoustic endpoints or speaker playback",
  );
});

it("splits packet gaps, ignores silence, and stops capture before drain events", () => {
  let now = 0;
  const timing = new LiveHandoffTiming(() => now);
  timing.audio("output", false);
  timing.audio("output", true);
  now = 301;
  timing.audio("output", true);
  timing.mark("capture_ended");
  now = 1000;
  timing.audio("output", true);
  timing.mark("handoff_received", "later");
  expect(timing.export().events).toEqual([
    { phase: "output_audio_activity", elapsedMs: 0, lastActivityElapsedMs: 0 },
    {
      phase: "output_audio_activity",
      elapsedMs: 301,
      lastActivityElapsedMs: 301,
    },
    { phase: "capture_ended", elapsedMs: 301 },
  ]);
});

it("bounds metadata and rejects arbitrary phase text", () => {
  const timing = new LiveHandoffTiming(() => 0);
  expect(() => timing.mark("private transcript" as never)).toThrow();
  for (let i = 0; i < 300; i++) timing.mark("input_caption_arrival");
  expect(timing.export().events).toHaveLength(256);
  expect(timing.export().dropped).toBe(44);
  for (let i = 0; i < 101; i++) timing.mark("handoff_received", String(i));
  expect(timing.export().events.filter((e) => e.handoffIndex)).toHaveLength(
    100,
  );
  timing.mark("execution_started", "0");
  expect(timing.export().events.at(-1)?.handoffIndex).toBe(1);
});

it("retains greeting and renewal provenance through caption floods and worker transfer", () => {
  let now = 0;
  const first = new LiveHandoffTiming(() => now);
  first.mark("greeting_trigger_sent");
  now = 540_000;
  first.mark("worker_boundary_sent");
  for (let i = 0; i < 300; i++) first.mark("output_caption_arrival");
  expect(
    first.export().events.some((e) => e.phase === "greeting_trigger_sent"),
  ).toBe(false);
  const successor = new LiveHandoffTiming(() => now);
  successor.restoreWorkerState(first.exportWorkerState());
  successor.mark("greeting_state_restored");
  successor.mark("worker_activated");
  expect(successor.export().continuity.map((e) => e.phase)).toEqual([
    "greeting_trigger_sent",
    "worker_boundary_sent",
    "greeting_state_restored",
    "worker_activated",
  ]);
  expect(successor.export().continuity[0].elapsedMs).toBe(0);
  for (let i = 0; i < 70; i++) successor.mark("worker_activated");
  expect(successor.export().continuity).toHaveLength(64);
  successor.mark("capture_ended");
  successor.mark("greeting_trigger_sent");
  expect(successor.export().continuity.at(-1)?.phase).toBe("worker_activated");
});
