// @vitest-environment node
import { expect, it, vi } from "vitest";
import { LiveGreetingGate, LIVE_CONTINUATION_POLICY } from "./live-greeting";
import { buildLiveSession, DEFAULT_LIVE_SETTINGS } from "./live-protocol";
const ready = {
  type: "session.input_audio.unmuted",
  client_event_id: "voice-ready-initial",
};
it("claims startup only for playback readiness and suppresses duplicate or replayed readiness", () => {
  const diagnostic = vi.fn();
  const gate = new LiveGreetingGate(diagnostic);
  expect(gate.claim(ready, false, false)).toBe(false);
  expect(gate.claim(ready, true, true)).toBe(false);
  expect(
    gate.claim(
      { ...ready, client_event_id: "worker-ready-probe" },
      true,
      false,
    ),
  ).toBe(false);
  expect(gate.exportWorkerState()).toBe(false);
  expect(gate.claim(ready, true, false)).toBe(true);
  expect(gate.claim(ready, true, false)).toBe(false);
  expect(
    gate.claim({ ...ready, client_event_id: "voice-ready-later" }, true, false),
  ).toBe(false);
  expect(
    diagnostic.mock.calls.filter(
      ([stage]) => stage === "greeting_trigger_claimed",
    ),
  ).toHaveLength(1);
  expect(diagnostic).toHaveBeenCalledWith("greeting_trigger_suppressed", true);
});
it("preserves the legacy boolean through successive worker checkpoints without re-greeting", () => {
  let worker = new LiveGreetingGate(vi.fn());
  expect(worker.claim(ready, true, false)).toBe(true);
  for (let i = 0; i < 4; i++) {
    const checkpoint = JSON.parse(
      JSON.stringify({ greeted: worker.exportWorkerState() }),
    );
    const diagnostic = vi.fn();
    worker = new LiveGreetingGate(diagnostic);
    worker.restoreWorkerState(checkpoint.greeted);
    expect(diagnostic).toHaveBeenCalledWith("greeting_state_restored", true);
    expect(worker.claim(ready, true, false)).toBe(false);
    worker.restoreWorkerState(false);
    expect(worker.claim(ready, true, false)).toBe(false);
  }
});
it("keeps an unused opening available through a pre-greeting checkpoint", () => {
  const gate = new LiveGreetingGate(vi.fn());
  gate.restoreWorkerState(false);
  expect(gate.claim(ready, true, false)).toBe(true);
});
it("applies ongoing-conversation guidance alongside custom greeting preferences without changing them", () => {
  const settings = {
    ...DEFAULT_LIVE_SETTINGS,
    greeting: "Greet me warmly by name.",
  };
  const built = buildLiveSession(settings);
  expect(built.instructions).toContain(`Greeting:\n${settings.greeting}`);
  expect(built.instructions).toContain(LIVE_CONTINUATION_POLICY);
  expect(built.instructions).toContain(
    'A short acknowledgment such as "okay" is not a return',
  );
  expect(settings.greeting).toBe("Greet me warmly by name.");
});
