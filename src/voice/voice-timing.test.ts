import { afterEach, expect, it, vi } from "vitest";
import { VoiceTiming } from "./voice-timing";
it("retains ordered startup markers without recording speech or device identifiers", () => {
  let now = 0;
  const timing = new VoiceTiming(
    "00000000-0000-4000-8000-000000000001",
    () => now,
  );
  for (const phase of [
    "remote_audio_attached",
    "output_playback_started",
    "greeting_trigger_sent",
    "output_caption_arrival",
  ] as const) {
    now += 10;
    timing.mark(phase);
  }
  expect(timing.export().events.map((event) => event.elapsedMs)).toEqual([
    10, 20, 30, 40,
  ]);
  expect(() =>
    timing.mark("output_playback_started", { deviceId: "private" }),
  ).toThrow();
});
it("keeps clock domains separate and preserves sequence identity without attributing commands", () => {
  let now = 10;
  const timing = new VoiceTiming(
    "00000000-0000-4000-8000-000000000001",
    () => now,
  );
  now = 30;
  timing.mark("caption_arrival", { providerEndMs: 9000 });
  now = 50;
  timing.mark("durable_sequence_applied", { sequence: 61 });
  expect(timing.export().events).toEqual([
    { phase: "caption_arrival", elapsedMs: 20, providerEndMs: 9000 },
    { phase: "durable_sequence_applied", elapsedMs: 40, sequence: 61 },
  ]);
  expect(() => timing.mark("caption_arrival", { text: "private" })).toThrow();
  expect(() => timing.mark("render_opportunity", { sequence: -1 })).toThrow();
  expect(timing.export().events).toHaveLength(2);
});
it("bounds retained metadata and exposes missing evidence rather than fabricating results", () => {
  const timing = new VoiceTiming(
    "00000000-0000-4000-8000-000000000001",
    () => 0,
  );
  expect(timing.export().events).toEqual([]);
  for (let sequence = 0; sequence < 300; sequence++)
    timing.mark("durable_sequence_applied", { sequence });
  expect(timing.export().dropped).toBe(44);
  expect(timing.export().events).toHaveLength(256);
  expect(timing.export().events[0].sequence).toBe(44);
});

it("ends capture before later canvas edits and attaches a verified server identity", () => {
  let now = 0;
  const timing = new VoiceTiming(
    "00000000-0000-4000-8000-000000000001",
    () => now,
  );
  timing.attachSession("00000000-0000-4000-8000-000000000002");
  timing.mark("session_ended");
  now = 100;
  timing.mark("durable_sequence_applied", { sequence: 900 });
  expect(timing.export().events).toHaveLength(1);
  expect(timing.export().serverSessionId).toBe(
    "00000000-0000-4000-8000-000000000002",
  );
});

it("records native handoff arrival and keeps provider offsets in their own clock", () => {
  let now = 10;
  const timing = new VoiceTiming(
    "00000000-0000-4000-8000-000000000001",
    () => now,
  );
  now = 45;
  timing.mark("handoff_arrival", { providerOffsetMs: 9000 });
  expect(timing.export().events).toEqual([
    { phase: "handoff_arrival", elapsedMs: 35, providerOffsetMs: 9000 },
  ]);
  expect(() =>
    timing.mark("handoff_arrival", { delegationId: "private" }),
  ).toThrow();
});

afterEach(() => {
  sessionStorage.clear();
  vi.restoreAllMocks();
  vi.resetModules();
});
const timingId = "00000000-0000-4000-8000-000000000001";

it("restores handoff and canvas timing through reload without continuing the old clock", async () => {
  const first = await import("./voice-timing");
  first.beginVoiceTiming("canvas", timingId, "owner");
  first.attachVoiceTimingSession(
    "canvas",
    "00000000-0000-4000-8000-000000000002",
  );
  first.markVoiceTiming("canvas", "handoff_arrival", {
    providerOffsetMs: 9000,
  });
  first.markVoiceTiming("canvas", "durable_sequence_applied", { sequence: 4 });
  const before = first.voiceTimingRecord("canvas", "owner");
  vi.resetModules();
  const reloaded = await import("./voice-timing");
  const after = reloaded.voiceTimingRecord("canvas", "owner");
  expect(after).toMatchObject({
    retention: "restored_after_refresh",
    captureState: "interrupted_by_refresh",
    serverSessionId: before?.serverSessionId,
    events: before?.events,
  });
  reloaded.markVoiceTiming("canvas", "durable_sequence_applied", {
    sequence: 5,
  });
  expect(reloaded.voiceTimingRecord("canvas", "owner")?.events).toEqual(
    before?.events,
  );
  expect(reloaded.voiceTimingRecord("other", "owner")).toBeNull();
  expect(reloaded.voiceTimingRecord("canvas", "other")).toBeNull();
  reloaded.clearVoiceTiming("canvas", "other");
  expect(reloaded.voiceTimingRecord("canvas", "owner")).not.toBeNull();
  reloaded.clearVoiceTiming("canvas", "owner");
  expect(reloaded.voiceTimingRecord("canvas", "owner")).toBeNull();
});

it("replaces the latest trial, rejects added private fields and expires saved records", async () => {
  const first = await import("./voice-timing");
  first.beginVoiceTiming("canvas", timingId, "owner");
  first.markVoiceTiming("canvas", "caption_arrival", { text: "private" });
  expect(first.voiceTimingRecord("canvas", "owner")?.events).toEqual([]);
  first.markVoiceTiming("canvas", "session_ended");
  const key = "thinking-canvas.voice-timing.v1";
  const stored = JSON.parse(sessionStorage.getItem(key)!);
  first.markVoiceTiming("canvas", "caption_arrival");
  expect(JSON.parse(sessionStorage.getItem(key)!)).toEqual(stored);
  vi.resetModules();
  const reloaded = await import("./voice-timing");
  expect(reloaded.voiceTimingRecord("canvas", "owner")?.captureState).toBe(
    "ended",
  );
  sessionStorage.setItem(key, JSON.stringify({ ...stored, text: "private" }));
  expect(reloaded.voiceTimingRecord("canvas", "owner")).toBeNull();
  sessionStorage.setItem(
    key,
    JSON.stringify({ ...stored, savedAtMs: Date.now() - 86400001 }),
  );
  expect(reloaded.voiceTimingRecord("canvas", "owner")).toBeNull();
  reloaded.beginVoiceTiming(
    "canvas",
    "00000000-0000-4000-8000-000000000003",
    "owner",
  );
  expect(
    reloaded.voiceTimingRecord("canvas", "owner")?.localSessionId,
  ).not.toBe(timingId);
});

it("keeps voice diagnostics usable if browser storage is blocked", async () => {
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new Error("Denied");
  });
  const timing = await import("./voice-timing");
  expect(() =>
    timing.beginVoiceTiming("canvas", timingId, "owner"),
  ).not.toThrow();
  timing.markVoiceTiming("canvas", "handoff_arrival", { providerOffsetMs: 50 });
  expect(timing.voiceTimingRecord("canvas", "owner")).toMatchObject({
    retention: "memory_only",
    events: [{ phase: "handoff_arrival", providerOffsetMs: 50 }],
  });
});
