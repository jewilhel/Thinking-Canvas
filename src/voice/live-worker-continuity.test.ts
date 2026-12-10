// @vitest-environment node
import { afterEach, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { LiveWorkerRenewal } from "./live-worker-renewal";
import { LiveTranscript } from "./live-transcript";

type Event = { type: string; client_event_id?: string; [key: string]: unknown };
type State = {
  transcript: ReturnType<LiveTranscript["exportWorkerState"]>;
  endingTranscript: ReturnType<LiveTranscript["exportWorkerState"]>;
  actions: string[];
};
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** In-memory transport/ownership ledger. Uses the real renewal, transcript and encrypted checkpoint code. */
function simulation() {
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
  const sessionId = randomUUID();
  const row = {
    worker_token: randomUUID() as string,
    standby_token: null as string | null,
    standby_ready_at: null as number | null,
    standby_expires_at: 0,
    ended_at: null,
    close_requested_at: null,
  };
  const failures: string[] = [],
    applied: string[] = [],
    stages: string[] = [];
  const workers: Array<{
    token: string;
    renewal: LiveWorkerRenewal<State>;
    transcript: LiveTranscript;
    actions: string[];
  }> = [];
  const channels = new Set<ReturnType<typeof channel>>();
  let blocked = false,
    quiet = true,
    invocationFailures = 0,
    withdrawStandby = false,
    dropOnePart = false,
    largestCheckpointMessage = 0,
    multipartMessages = 0,
    droppedParts = 0;
  function channel() {
    const callbacks = new Map<string, (p: { payload: unknown }) => void>();
    let pendingParts: Array<{ event: string; payload: unknown }> = [];
    function broadcast(message: { event: string; payload: unknown }) {
      if (
        dropOnePart &&
        message.event === "checkpoint-part" &&
        (message.payload as { index: number }).index === 1
      ) {
        dropOnePart = false;
        droppedParts++;
        return;
      }
      for (const other of channels)
        if (other !== c) {
          other.deliver(message);
          other.deliver(message);
        }
    }
    const c = {
      on(
        _kind: string,
        filter: { event: string },
        cb: (p: { payload: unknown }) => void,
      ) {
        callbacks.set(filter.event, cb);
        return c;
      },
      subscribe(cb: (s: string) => void) {
        channels.add(c);
        cb("SUBSCRIBED");
        return c;
      },
      async send(message: { event: string; payload: unknown }) {
        if (message.event === "checkpoint-part") multipartMessages++;
        largestCheckpointMessage = Math.max(
          largestCheckpointMessage,
          Buffer.byteLength(JSON.stringify(message)),
        );
        if (message.event === "checkpoint-part") {
          pendingParts.push(message);
          if (
            pendingParts.length === (message.payload as { count: number }).count
          ) {
            const batch = pendingParts;
            pendingParts = [];
            for (const part of batch.reverse()) broadcast(part);
          }
        } else broadcast(message);
        return "ok";
      },
      deliver(message: { event: string; payload: unknown }) {
        callbacks.get(message.event)?.({
          payload: structuredClone(message.payload),
        });
      },
    };
    return c;
  }
  const db = {
    channel,
    removeChannel: async (c: ReturnType<typeof channel>) => {
      channels.delete(c);
    },
    from: () => {
      const q = {
        select: () => q,
        eq: () => q,
        single: async () => ({ data: { ...row }, error: null }),
      };
      return q;
    },
    rpc: async (name: string, args: Record<string, string>) => {
      let ok = false;
      if (name === "prepare_live_voice_worker") {
        ok = row.worker_token === args.target_worker && !row.standby_token;
        if (ok) {
          row.standby_token = args.target_next;
          row.standby_expires_at = Date.now() + 60_000;
          row.standby_ready_at = null;
        }
      } else if (name === "ready_live_voice_worker") {
        ok =
          row.standby_token === args.target_worker &&
          Date.now() < row.standby_expires_at;
        if (ok) row.standby_ready_at = Date.now();
      } else if (name === "commit_live_voice_worker") {
        ok =
          row.worker_token === args.target_worker &&
          row.standby_token === args.target_next &&
          row.standby_ready_at !== null &&
          Date.now() < row.standby_expires_at;
        if (ok) {
          row.worker_token = args.target_next;
          row.standby_token = null;
          row.standby_ready_at = null;
        }
      } else if (name === "abort_live_voice_worker") {
        ok =
          row.worker_token === args.target_worker &&
          row.standby_token === args.target_next;
        if (ok) {
          row.standby_token = null;
          row.standby_ready_at = null;
        }
      } else if (name === "withdraw_live_voice_worker") {
        ok = row.standby_token === args.target_worker;
        if (ok) {
          row.standby_token = null;
          row.standby_ready_at = null;
        }
      } else throw Error(`Unexpected RPC: ${name}`);
      return { data: ok, error: null };
    },
  } as unknown as SupabaseClient;
  function deliver(w: (typeof workers)[number], e: Event) {
    if (w.renewal.intercept(e)) return;
    receive(w, e);
  }
  function receive(w: (typeof workers)[number], e: Event) {
    if (
      e.type === "session.input_transcript.delta" ||
      e.type === "session.output_transcript.delta"
    )
      w.transcript.append(e, sessionId, 0);
    if (e.type === "test.action") {
      if (row.worker_token !== w.token)
        throw Error("Non-owner executed action");
      w.actions.push(String(e.id));
      applied.push(String(e.id));
    }
  }
  async function spawn(token: string, previous?: string) {
    const w = {
      token,
      transcript: new LiveTranscript(),
      actions: [] as string[],
      renewal: undefined as unknown as LiveWorkerRenewal<State>,
    };
    w.renewal = new LiveWorkerRenewal<State>({
      db,
      key: "synthetic-only",
      sessionId,
      identity: { token, previous, startedAt: Date.now() },
      origin: "https://synthetic.invalid",
      cookie: "synthetic=1",
      canCheckpoint: () => !blocked,
      outputQuiet: () => quiet,
      capture: () => ({
        transcript: w.transcript.exportWorkerState(),
        endingTranscript: w.transcript.exportWorkerState(),
        actions: w.actions,
      }),
      restore: (s) => {
        w.transcript.restoreWorkerState(s.transcript);
        w.actions = s.actions;
      },
      send: (e) => {
        const ack = {
          type:
            e.type === "session.update"
              ? "session.updated"
              : "session.thinking.appended",
          client_event_id: String(e.event_id),
        };
        for (const worker of workers) deliver(worker, ack);
      },
      receive: (e) => receive(w, e),
      retire: () => {
        void w.renewal.close();
      },
      fail: (reason) => {
        if (row.worker_token === token) failures.push(reason);
        void w.renewal.close();
      },
      diagnostic: (stage) => stages.push(stage),
    });
    workers.push(w);
    await w.renewal.start();
    if (previous) w.renewal.providerConnected();
    return w;
  }
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: URL, init: RequestInit) => {
      if (invocationFailures > 0) {
        invocationFailures--;
        return { status: 503 };
      }
      const { renewal } = JSON.parse(String(init.body));
      const w = await spawn(renewal.token, renewal.previous);
      if (withdrawStandby) {
        withdrawStandby = false;
        await db.rpc("withdraw_live_voice_worker", {
          target_id: sessionId,
          target_worker: w.token,
        });
        await w.renewal.close();
      }
      return { status: 202 };
    }),
  );
  return {
    start: () => spawn(row.worker_token),
    async advance(ms: number) {
      await vi.advanceTimersByTimeAsync(ms);
    },
    publish(e: Event) {
      for (const w of workers) deliver(w, e);
    },
    append(count: number, from: number) {
      for (let i = 0; i < count; i++) {
        const at = from + i;
        const event: Event = {
          type:
            i % 2
              ? "session.output_transcript.delta"
              : "session.input_transcript.delta",
          event_id: randomUUID(),
          delta: "test ",
          start_ms: at,
          end_ms: at + 1,
        };
        for (const w of workers) deliver(w, event);
      }
    },
    get active() {
      return workers.find((w) => w.token === row.worker_token)!;
    },
    get droppedParts() {
      return droppedParts;
    },
    get multipartMessages() {
      return multipartMessages;
    },
    get largestCheckpointMessage() {
      return largestCheckpointMessage;
    },
    workers,
    failures,
    applied,
    stages,
    setBlocked: (v: boolean) => {
      blocked = v;
    },
    setQuiet: (v: boolean) => {
      quiet = v;
    },
    failInvocations: (n: number) => {
      invocationFailures = n;
    },
    withdrawNext: () => {
      withdrawStandby = true;
    },
    dropPart: () => {
      dropOnePart = true;
    },
    close: async () => {
      for (const w of workers) await w.renewal.close();
    },
  };
}

it("preserves a growing conversation and single action ownership through a simulated hour", async () => {
  const s = simulation();
  try {
    await s.start();
    for (let minute = 0; minute < 60; minute++) {
      s.append(120, minute * 60_000);
      if (minute === 27) s.dropPart();
      s.publish({ type: "test.action", id: `action-${minute}` });
      await s.advance(60_000);
    }
    expect(s.failures).toEqual([]);
    expect(s.applied).toEqual(
      Array.from({ length: 60 }, (_, i) => `action-${i}`),
    );
    expect(s.active.actions).toEqual(s.applied);
    expect(s.active.transcript.exportWorkerState().fragments).toHaveLength(
      7200,
    );
    expect(
      s.workers.filter((w) => w.renewal.retired).length,
    ).toBeGreaterThanOrEqual(6);
    expect(s.largestCheckpointMessage).toBeLessThan(256_000);
    expect(s.multipartMessages).toBeGreaterThan(0);
    expect(s.droppedParts).toBe(1);
  } finally {
    await s.close();
  }
}, 30_000);

it("keeps the active call when an unusable standby withdraws before transfer", async () => {
  const s = simulation();
  try {
    await s.start();
    s.withdrawNext();
    await s.advance(11 * 60_000);
    expect(s.failures).toEqual([]);
    expect(s.stages).toContain("activated");
    s.publish({ type: "test.action", id: "after-retry" });
    expect(s.applied).toEqual(["after-retry"]);
  } finally {
    await s.close();
  }
});

it("retries transient invocation failures while the active worker still has time", async () => {
  const s = simulation();
  try {
    await s.start();
    s.failInvocations(3);
    await s.advance(11 * 60_000);
    expect(s.failures).toEqual([]);
    expect(s.stages).toContain("activated");
  } finally {
    await s.close();
  }
});

it("stops once at the worker deadline if replacement transport never recovers", async () => {
  const s = simulation();
  try {
    await s.start();
    s.failInvocations(100);
    await s.advance(16 * 60_000);
    expect(s.failures).toEqual(["worker_renewal_failed"]);
    expect(s.stages).not.toContain("activated");
    expect(vi.mocked(fetch).mock.calls.length).toBeLessThan(15);
  } finally {
    await s.close();
  }
});
