// @vitest-environment node
import { afterEach, expect, it, vi } from "vitest";
import {
  NativeDecisionController,
  signNativeSnapshot,
  verifyNativeSnapshot,
} from "./native-decisions";
import { liveDelegationSignature } from "./live-delegation-signature";
import type { NativeCanvasSnapshot } from "./native-decisions-contract";
const object = "00000000-0000-4000-8000-000000000006";
const snapshot: NativeCanvasSnapshot = {
  sequence: 1,
  viewRevision: 1,
  selectedIds: [object],
  previousTargetIds: [],
  candidates: [{ id: object, label: "Pine" }],
};
function setup() {
  const hooks = {
    send: vi.fn(),
    deliver: vi.fn(),
    ready: vi.fn(),
    meter: vi.fn().mockResolvedValue(undefined),
    failure: vi.fn(),
    diagnostic: vi.fn(),
  };
  const controller = new NativeDecisionController(hooks);
  controller.start(structuredClone(snapshot));
  const ack = () => {
    const sent = hooks.send.mock.lastCall![0];
    controller.receive({
      type:
        sent.type === "session.update"
          ? "session.updated"
          : "decision.item.created",
      client_event_id: sent.event_id,
    });
  };
  return { controller, hooks, ack };
}
afterEach(() => vi.useRealTimers());
it("binds signed context to both session and contents", () => {
  const signature = signNativeSnapshot("secret", "session", snapshot);
  expect(
    verifyNativeSnapshot("secret", "session", { snapshot, signature }),
  ).toEqual(snapshot);
  expect(
    verifyNativeSnapshot("secret", "other", { snapshot, signature }),
  ).toBeNull();
  expect(
    verifyNativeSnapshot("secret", "session", {
      snapshot: { ...snapshot, selectedIds: [] },
      signature,
    }),
  ).toBeNull();
});
it("waits for context acknowledgement, then acknowledges questions before replacement context", () => {
  const { controller: c, hooks: h, ack } = setup();
  expect(h.ready).not.toHaveBeenCalled();
  c.receive({ type: "decision.item.created", client_event_id: "wrong" });
  expect(h.ready).not.toHaveBeenCalled();
  ack();
  expect(h.ready).toHaveBeenCalledOnce();
  c.updateSelection([]);
  expect(h.send.mock.lastCall![0].type).toBe("session.update");
  ack();
  expect(h.send.mock.lastCall![0].type).toBe("decision.item.create");
  ack();
  expect(c.busy).toBe(false);
  c.updateTargets([object]);
  ack();
  ack();
  c.updateView({ ...snapshot, sequence: 2, selectedIds: [] });
  ack();
  ack();
  expect(c.exportWorkerState().acknowledged?.previousTargetIds).toEqual([
    object,
  ]);
});
it("correlates native completions, ignores trigger results, and delivers each delegation once", async () => {
  const { controller: c, hooks: h, ack } = setup();
  ack();
  const created = {
    type: "session.delegation.created",
    delegation: { id: "del1", target: "decisions", kind: "conversation" },
  };
  c.receive(created);
  expect(c.awaitingDecision).toBe(true);
  c.receive(created);
  const event = {
    type: "decision.event",
    delegation_id: "del1",
    event: {
      type: "decision.completed",
      decision: {
        model: "gpt-6-luna",
        answers: [],
        usage: { input_tokens: 135, output_tokens: 0 },
      },
    },
  };
  c.receive({ ...event, trigger_id: "trigger" });
  expect(h.deliver).not.toHaveBeenCalled();
  c.receive({ ...event, delegation_id: "foreign" });
  expect(h.deliver).not.toHaveBeenCalled();
  c.receive(event);
  c.receive(event);
  expect(h.deliver).toHaveBeenCalledOnce();
  expect(c.awaitingDecision).toBe(false);
  expect(h.deliver.mock.lastCall![0].delegation.target).toBe("client");
  expect(c.takeReceipt("del1")).toMatchObject({
    outcome: "completed",
    stale: false,
  });
  expect(c.takeReceipt("del1")).toBeUndefined();
  await c.close();
  expect(h.meter).toHaveBeenCalledWith("del1", "completed", expect.anything());
});
it("rejects context changes across an in-flight decision and preserves pending work across renewal", async () => {
  const { controller: c, ack } = setup();
  ack();
  c.receive({
    type: "session.delegation.created",
    delegation: { id: "del", target: "decisions" },
  });
  c.updateSelection([]);
  const next = setup();
  next.controller.restoreWorkerState(c.exportWorkerState());
  next.controller.receive({
    type: "decision.event",
    delegation_id: "del",
    event: {
      type: "decision.completed",
      decision: { model: "gpt-6-luna", answers: [] },
    },
  });
  expect(next.controller.takeReceipt("del")).toMatchObject({ stale: true });
  await c.close(false);
  await next.controller.close();
});
it("bounds missing decisions and missing context acknowledgements", async () => {
  vi.useFakeTimers();
  const { controller: c, hooks: h, ack } = setup();
  ack();
  c.receive({
    type: "session.delegation.created",
    delegation: { id: "del", target: "decisions" },
  });
  vi.advanceTimersByTime(4001);
  c.tick();
  expect(c.takeReceipt("del")).toMatchObject({ outcome: "unavailable" });
  c.tick();
  expect(h.deliver).toHaveBeenCalledOnce();
  c.updateSelection([]);
  vi.advanceTimersByTime(4001);
  c.tick();
  expect(h.failure).not.toHaveBeenCalled();
  expect(h.diagnostic).toHaveBeenCalledWith("native_context_questions_timeout");
  expect(c.exportWorkerState().sync).toBeUndefined();
  await c.close();
});

it("binds native receipts into the existing worker request signature", () => {
  const receipt = { snapshot, stale: false, outcome: "unavailable" as const };
  const signed = liveDelegationSignature(
    "secret",
    "session",
    "delegation",
    undefined,
    "worker",
    receipt,
  );
  expect(signed).not.toBe(
    liveDelegationSignature(
      "secret",
      "session",
      "delegation",
      undefined,
      "worker",
    ),
  );
  expect(signed).not.toBe(
    liveDelegationSignature(
      "secret",
      "session",
      "delegation",
      undefined,
      "worker",
      { ...receipt, stale: true },
    ),
  );
});

function completion(id: string) {
  return {
    type: "decision.event",
    delegation_id: id,
    event: {
      type: "decision.completed",
      decision: { model: "gpt-6-luna", answers: [] },
    },
  };
}
function delegate(c: NativeDecisionController, id: string) {
  c.receive({
    type: "session.delegation.created",
    delegation: { id, target: "decisions" },
  });
}
it.each(["questions", "context"] as const)(
  "recovers a rejected %s refresh with fresh IDs and no repeated startup",
  async (phase) => {
    vi.useFakeTimers();
    const { controller: c, hooks: h, ack } = setup();
    ack();
    c.updateView({ ...snapshot, sequence: 2 });
    if (phase === "context") ack();
    const rejectedId = h.send.mock.lastCall![0].event_id;
    expect(
      c.receive({ type: "error", error: { client_event_id: rejectedId } }),
    ).toBe(true);
    expect(h.failure).not.toHaveBeenCalled();
    expect(c.busy).toBe(false);
    c.updateView({ ...snapshot, sequence: 3 });
    c.tick();
    expect(h.send.mock.lastCall![0].event_id).toBe(rejectedId);
    vi.advanceTimersByTime(1000);
    c.tick();
    expect(h.send.mock.lastCall![0].type).toBe("session.update");
    expect(h.send.mock.lastCall![0].event_id).not.toBe(rejectedId);
    // Late rejection and acknowledgment cannot cancel/confirm the new attempt.
    c.receive({ type: "error", client_event_id: rejectedId });
    c.receive({ type: "decision.item.created", client_event_id: rejectedId });
    expect(c.busy).toBe(true);
    ack();
    ack();
    expect(c.exportWorkerState().acknowledged?.sequence).toBe(3);
    expect(c.busy).toBe(false);
    expect(h.ready).toHaveBeenCalledOnce();
    expect(h.failure).not.toHaveBeenCalled();
    await c.close();
  },
);
it("keeps work born during uncertain context stale even when it completes after recovery", async () => {
  vi.useFakeTimers();
  const { controller: c, hooks: h, ack } = setup();
  ack();
  c.updateView({ ...snapshot, sequence: 2 });
  vi.advanceTimersByTime(4000);
  c.tick();
  delegate(c, "during-backoff");
  vi.advanceTimersByTime(1000);
  c.tick();
  ack();
  ack();
  c.receive(completion("during-backoff"));
  expect(c.takeReceipt("during-backoff")).toMatchObject({ stale: true });
  expect(h.deliver.mock.lastCall![1]).toBe(false);
  delegate(c, "fresh");
  c.receive(completion("fresh"));
  expect(c.takeReceipt("fresh")).toMatchObject({ stale: false });
  expect(h.deliver.mock.lastCall![1]).toBe(true);
  await c.close();
});
it("gives the context phase its own deadline after a slow questions acknowledgment", async () => {
  vi.useFakeTimers();
  const { controller: c, hooks: h, ack } = setup();
  ack();
  c.updateSelection([]);
  vi.advanceTimersByTime(3500);
  ack();
  vi.advanceTimersByTime(3500);
  c.tick();
  expect(c.busy).toBe(true);
  expect(h.diagnostic).not.toHaveBeenCalledWith(
    "native_context_context_timeout",
  );
  ack();
  expect(c.busy).toBe(false);
  expect(h.failure).not.toHaveBeenCalled();
  await c.close();
});
it("preserves retry quarantine across worker renewal and stops retrying after close", async () => {
  vi.useFakeTimers();
  const f = setup();
  f.ack();
  f.controller.updateSelection([]);
  vi.advanceTimersByTime(4000);
  f.controller.tick();
  const successor = new NativeDecisionController(f.hooks);
  successor.restoreWorkerState(f.controller.exportWorkerState());
  await f.controller.close(false);
  vi.advanceTimersByTime(1000);
  successor.tick();
  const questions = f.hooks.send.mock.lastCall![0];
  expect(questions.type).toBe("session.update");
  delegate(successor, "during-renewal");
  successor.receive(completion("during-renewal"));
  expect(successor.takeReceipt("during-renewal")).toMatchObject({
    stale: true,
  });
  await successor.close();
  const calls = f.hooks.send.mock.calls.length;
  vi.advanceTimersByTime(60_000);
  successor.tick();
  f.controller.tick();
  expect(f.hooks.send).toHaveBeenCalledTimes(calls);
  expect(f.hooks.failure).not.toHaveBeenCalled();
});
it("backs off repeated context failures and handles send exceptions without stopping a ready call", async () => {
  vi.useFakeTimers();
  const { controller: c, hooks: h, ack } = setup();
  ack();
  h.send.mockImplementation(() => {
    throw Error("transport unavailable");
  });
  c.updateSelection([]);
  for (const delay of [1000, 2000, 4000, 8000, 15000, 15000]) {
    const calls = h.send.mock.calls.length;
    vi.advanceTimersByTime(delay - 1);
    c.tick();
    expect(h.send).toHaveBeenCalledTimes(calls);
    vi.advanceTimersByTime(1);
    c.tick();
    expect(h.send).toHaveBeenCalledTimes(calls + 1);
  }
  expect(h.failure).not.toHaveBeenCalled();
  await c.close();
});
it("keeps distinct fatal diagnostics for startup and usage-recording failures", async () => {
  vi.useFakeTimers();
  const f = setup();
  vi.advanceTimersByTime(4000);
  f.controller.tick();
  expect(f.hooks.failure).toHaveBeenCalledWith(
    "native_initial_context_timeout",
  );
  await f.controller.close();
  const g = setup();
  g.ack();
  g.hooks.meter.mockRejectedValue(Error("accounting unavailable"));
  delegate(g.controller, "usage-failure");
  await g.controller.close();
  expect(g.hooks.failure).toHaveBeenCalledWith("native_usage_recording_failed");
});
