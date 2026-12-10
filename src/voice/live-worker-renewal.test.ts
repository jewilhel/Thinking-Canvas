// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { LiveWorkerRenewal, workerRenewalAfterMs } from "./live-worker-renewal";
import { randomBytes } from "node:crypto";
const sessionId = "10000000-0000-4000-8000-000000000001",
  oldToken = "20000000-0000-4000-8000-000000000001";
type Event = { type: string; client_event_id?: string; [k: string]: unknown };
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(100000);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
function fixture() {
  const callbacks = new Map<string, ((p: { payload: unknown }) => void)[]>();
  const row = {
    worker_token: oldToken,
    standby_token: null as string | null,
    standby_ready_at: null as string | null,
    ended_at: null,
    close_requested_at: null,
  };
  const rpc = vi.fn(async (name: string, args: Record<string, string>) => {
    if (name === "prepare_live_voice_worker") {
      row.standby_token = args.target_next;
      return { data: true, error: null };
    }
    if (name === "ready_live_voice_worker") {
      row.standby_ready_at = "ready";
      return { data: true, error: null };
    }
    if (name === "commit_live_voice_worker") {
      if (row.worker_token !== args.target_worker)
        return { data: false, error: null };
      row.worker_token = args.target_next;
      row.standby_token = null;
      return { data: true, error: null };
    }
    if (name === "abort_live_voice_worker") {
      if (row.worker_token !== args.target_worker)
        return { data: false, error: null };
      row.standby_token = null;
      row.standby_ready_at = null;
      return { data: true, error: null };
    }
    throw new Error("Unexpected RPC");
  });
  let dropCheckpoints = false,
    ackProvider = true,
    child: LiveWorkerRenewal<{ events: string[] }> | undefined,
    canCheckpoint = true,
    outputQuiet = true,
    currentCookie = "access=initial",
    retainedContext = "";
  const channel = () => ({
    on(
      _kind: string,
      filter: { event: string },
      cb: (p: { payload: unknown }) => void,
    ) {
      callbacks.set(filter.event, [...(callbacks.get(filter.event) ?? []), cb]);
      return this;
    },
    subscribe(cb: (s: string) => void) {
      cb("SUBSCRIBED");
      return this;
    },
    async send(message: { event: string; payload: unknown }) {
      if (!(dropCheckpoints && message.event === "checkpoint"))
        for (const cb of callbacks.get(message.event) ?? [])
          cb({ payload: JSON.parse(JSON.stringify(message.payload)) });
      return "ok";
    },
  });
  const query = {
    select: () => query,
    eq: () => query,
    single: async () => ({ data: { ...row }, error: null }),
  };
  const db = {
    rpc,
    channel,
    from: () => query,
    removeChannel: async () => {},
  } as unknown as SupabaseClient;
  const oldEvents: string[] = [],
    childEvents: string[] = [],
    sent: Event[] = [],
    providerCommands: Event[] = [],
    retire = vi.fn(),
    fail = vi.fn(),
    restore = vi.fn();
  const dispatch = (
    worker: LiveWorkerRenewal<{ events: string[] }>,
    event: Event,
    events: string[],
  ) => {
    if (!worker.intercept(event) && event.type === "request")
      events.push(String(event.id));
  };
  const parentSend = (event: Event) => {
    sent.push(event);
    const ack = {
      type: "session.thinking.appended",
      client_event_id: String(event.event_id),
    };
    dispatch(parent, ack, oldEvents);
    if (child) dispatch(child, ack, childEvents);
    const after = { type: "request", id: "after-boundary" };
    dispatch(parent, after, oldEvents);
    if (child) dispatch(child, after, childEvents);
  };
  const parent: LiveWorkerRenewal<{ events: string[] }> = new LiveWorkerRenewal(
    {
      db,
      key: "test-key",
      sessionId,
      identity: { token: oldToken },
      origin: "https://example.test",
      cookie: () => currentCookie,
      canCheckpoint: () => canCheckpoint,
      outputQuiet: () => outputQuiet,
      capture: () => ({
        events: [...oldEvents],
        ...(retainedContext ? { context: retainedContext } : {}),
      }),
      restore: () => {},
      send: parentSend,
      receive: (e) => {
        if (e.type === "request") oldEvents.push(String(e.id));
      },
      retire,
      fail,
    },
  );
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, options: RequestInit) => {
      const body = JSON.parse(String(options.body));
      child = new LiveWorkerRenewal<{ events: string[] }>({
        db,
        key: "test-key",
        sessionId,
        identity: body.renewal,
        origin: "https://example.test",
        cookie: "",
        canCheckpoint: () => true,
        capture: () => ({ events: [] }),
        restore: (s) => {
          restore(s);
          childEvents.push(...s.events);
        },
        send: (event) => {
          providerCommands.push(event);
          if (ackProvider && event.type === "session.update")
            child!.intercept({
              type: "session.updated",
              client_event_id: String(event.event_id),
            });
        },
        receive: (e) => {
          if (e.type === "request") childEvents.push(String(e.id));
        },
        retire: () => {},
        fail,
      });
      await child.start();
      // Attaching to an existing session need not replay its startup event.
      child.providerConnected();
      child.intercept({ type: "request", id: "before-boundary" });
      return { status: 202 };
    }),
  );
  return {
    parent,
    get child() {
      return child!;
    },
    row,
    rpc,
    oldEvents,
    childEvents,
    sent,
    providerCommands,
    retire,
    fail,
    restore,
    dispatch,
    setBusy: (busy: boolean) => (canCheckpoint = !busy),
    setOutputQuiet: (quiet: boolean) => (outputQuiet = quiet),
    setCookie: (cookie: string) => (currentCookie = cookie),
    setContext: (value: string) => (retainedContext = value),
    setDrop: (v: boolean) => (dropCheckpoints = v),
    setProviderAck: (v: boolean) => (ackProvider = v),
  };
}
async function prepare(f: ReturnType<typeof fixture>) {
  await f.parent.start();
  f.dispatch(f.parent, { type: "request", id: "before-boundary" }, f.oldEvents);
  vi.setSystemTime(641000);
  await f.parent.tick();
  await f.child.tick();
}
describe("worker renewal ownership and event boundary", () => {
  it("commits a large checkpoint only after all ciphertext parts restore on the successor", async () => {
    const f = fixture();
    const context = randomBytes(300_000).toString("base64");
    f.setContext(context);
    await prepare(f);
    await f.parent.tick();
    vi.setSystemTime(642100);
    await f.parent.tick();
    await f.child.tick();
    await f.parent.tick();
    await f.child.tick();
    expect(f.restore).toHaveBeenCalledWith(
      expect.objectContaining({ context }),
    );
    expect(f.parent.retired).toBe(true);
    expect(f.child.paused).toBe(false);
    expect(f.fail).not.toHaveBeenCalled();
    await f.parent.close();
    await f.child.close();
  });
  it("uses the latest access credentials when invoking a replacement", async () => {
    const f = fixture();
    f.setCookie("access=refreshed");
    await prepare(f);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      expect.any(URL),
      expect.objectContaining({
        headers: expect.objectContaining({ Cookie: "access=refreshed" }),
      }),
    );
    await f.parent.close();
    await f.child.close();
  });
  it("prepares during output but waits to transfer, without exhausting retries on long answers", async () => {
    const f = fixture();
    f.setOutputQuiet(false);
    await prepare(f);
    await f.parent.tick();
    expect(globalThis.fetch).toHaveBeenCalledOnce();
    expect(f.sent).toHaveLength(0);
    // Four long output windows exceed the old lifetime attempt allowance.
    for (let attempt = 0; attempt < 4; attempt++) {
      vi.setSystemTime(Date.now() + 50_001);
      await f.parent.tick();
      await f.child.close();
      vi.setSystemTime(Date.now() + 5001);
      await f.parent.tick();
      await f.child.tick();
      await f.parent.tick();
    }
    expect(globalThis.fetch).toHaveBeenCalledTimes(5);
    f.setOutputQuiet(true);
    await f.parent.tick();
    expect(f.sent).toHaveLength(1);
    expect(f.fail).not.toHaveBeenCalled();
    await f.parent.close();
    await f.child.close();
  });
  it("requires a fresh sideband acknowledgment rather than a replayed startup event", async () => {
    const f = fixture();
    f.setProviderAck(false);
    await prepare(f);
    f.child.intercept({ type: "session.started" });
    await f.child.tick();
    expect(
      f.rpc.mock.calls.some(([name]) => name === "ready_live_voice_worker"),
    ).toBe(false);
    f.child.intercept({
      type: "session.updated",
      client_event_id: "unrelated",
    });
    await f.child.tick();
    expect(f.row.standby_ready_at).toBeNull();
    f.child.intercept({
      type: "session.updated",
      client_event_id: String(f.providerCommands[0].event_id),
    });
    await f.child.tick();
    expect(f.row.standby_ready_at).toBe("ready");
    expect(f.providerCommands[0]).toMatchObject({
      type: "session.update",
      session: {},
    });
    await f.parent.close();
    await f.child.close();
  });
  it("bounds the qualification interval while leaving the normal nine-minute default", () => {
    expect(workerRenewalAfterMs("60")).toBe(60_000);
    for (const value of [undefined, "", "NaN", "0", "29", "541", "60.5"])
      expect(workerRenewalAfterMs(value)).toBe(540_000);
  });
  it("transfers state once, drains only later events and retires without another conversation", async () => {
    const f = fixture();
    await prepare(f);
    await f.parent.tick(); // boundary
    expect(f.parent.paused).toBe(true);
    vi.setSystemTime(642100);
    await f.parent.tick();
    await f.child.tick();
    await f.parent.tick();
    await f.child.tick();
    expect(f.retire).toHaveBeenCalledOnce();
    expect(f.parent.retired).toBe(true);
    expect(f.child.paused).toBe(false);
    expect(f.restore).toHaveBeenCalledOnce();
    expect(f.childEvents).toEqual(["before-boundary", "after-boundary"]);
    expect(f.parent.intercept({ type: "request", id: "late-old" })).toBe(true);
    await f.child.tick();
    expect(f.restore).toHaveBeenCalledOnce();
    expect(f.fail).not.toHaveBeenCalled();
    await f.parent.close();
    await f.child.close();
  });
  it("waits for current effects to settle before emitting the boundary", async () => {
    const f = fixture();
    await prepare(f);
    f.setBusy(true);
    await f.parent.tick();
    expect(f.sent).toHaveLength(0);
    f.setBusy(false);
    await f.parent.tick();
    expect(f.sent).toHaveLength(1);
    expect(f.sent[0].content).toBe(
      `Application checkpoint ID: ${f.sent[0].event_id}.`,
    );
    await f.parent.close();
    await f.child.close();
  });
  it("defers replacement preparation while the conversation or executor is busy", async () => {
    const f = fixture();
    await f.parent.start();
    f.setBusy(true);
    vi.setSystemTime(641000);
    await f.parent.tick();
    expect(globalThis.fetch).not.toHaveBeenCalled();
    expect(f.rpc).not.toHaveBeenCalled();
    f.setBusy(false);
    await f.parent.tick();
    expect(globalThis.fetch).toHaveBeenCalledOnce();
    await f.parent.close();
    await f.child.close();
  });
  it("does not resume after an abort loses ownership", async () => {
    const f = fixture();
    f.setDrop(true);
    await prepare(f);
    await f.parent.tick();
    f.row.worker_token = crypto.randomUUID();
    f.row.standby_token = null;
    vi.setSystemTime(654001);
    await f.parent.tick();
    await Promise.resolve();
    expect(f.fail).toHaveBeenCalledWith("worker_transfer_ownership_unknown");
    expect(f.oldEvents).toEqual(["before-boundary"]);
    expect(f.retire).not.toHaveBeenCalled();
    await f.parent.close();
    await f.child.close();
  });
  it("resumes buffered events once if checkpoint receipt is lost before commit", async () => {
    const f = fixture();
    f.setDrop(true);
    await prepare(f);
    await f.parent.tick();
    vi.setSystemTime(654001);
    await f.parent.tick();
    expect(f.parent.paused).toBe(false);
    expect(f.row.worker_token).toBe(oldToken);
    expect(f.oldEvents).toEqual(["before-boundary", "after-boundary"]);
    expect(f.retire).not.toHaveBeenCalled();
    await f.parent.close();
    await f.child.close();
  });
});
