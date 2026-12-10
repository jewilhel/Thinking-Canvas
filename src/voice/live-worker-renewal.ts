import type { SupabaseClient, RealtimeChannel } from "@supabase/supabase-js";
import { liveAudioActivity } from "./live-audio-activity";
import {
  checkpointReceipt,
  openWorkerCheckpoint,
  sealWorkerCheckpoint,
  workerInvocationSignature,
  workerCheckpointParts,
  WorkerCheckpointAssembly,
  type WorkerEnvelope,
} from "./worker-checkpoint";

type Event = { type: string; client_event_id?: string; [key: string]: unknown };
export type WorkerIdentity = {
  token: string;
  previous?: string;
  startedAt?: number;
  renewAfterMs?: number;
};
/** Preview qualification can shorten renewal without shortening the conversation. */
export function workerRenewalAfterMs(value?: string) {
  const seconds = Number(value);
  return Number.isInteger(seconds) && seconds >= 30 && seconds <= 540
    ? seconds * 1000
    : 540_000;
}
type Phase =
  "active" | "standby" | "boundary" | "checkpoint" | "retired" | "failed";
/** Media remains on the browser's existing WebRTC connection. No snapshot is persisted. */
export class LiveWorkerRenewal<State> {
  private phase: Phase;
  private channel?: RealtimeChannel;
  private joined = false;
  private providerReady = false;
  private readonly providerProbe = `worker-ready:${crypto.randomUUID()}`;
  private readySent = false;
  private next?: string;
  private boundary?: string;
  private sealed?: WorkerEnvelope;
  private prepared?: { envelope: WorkerEnvelope; state: State };
  private buffer: Event[] = [];
  private bufferBytes = 0;
  private busy = false;
  private closed = false;
  private lastSent = 0;
  private attemptStarted = 0;
  private frozenAt = 0;
  private nextAttempt = 0;
  private attempts = 0;
  private standbyReady = false;
  private lastBlockedDiagnostic = -Infinity;
  private receipt = false;
  private timer?: ReturnType<typeof setInterval>;
  private readonly born: number;
  private assembly?: WorkerCheckpointAssembly;
  get paused() {
    return this.phase !== "active";
  }
  get retired() {
    return this.phase === "retired";
  }
  get standby() {
    return this.phase === "standby";
  }
  /** Prove this sideband can exchange commands; startup events may be historical. */
  providerConnected() {
    if (this.closed || this.phase !== "standby") return;
    this.options.diagnostic?.("standby_provider_connected");
    this.options.send({
      type: "session.update",
      event_id: this.providerProbe,
      session: {},
    });
  }
  constructor(
    private options: {
      db: SupabaseClient;
      key: string;
      sessionId: string;
      identity: WorkerIdentity;
      origin: string;
      cookie: string | (() => string);
      canCheckpoint: () => boolean;
      outputQuiet?: () => boolean;
      capture: () => State;
      restore: (state: State) => void;
      send: (event: Event) => void;
      receive: (event: Event) => void;
      retire: () => void;
      fail: (reason: string) => void;
      diagnostic?: (stage: string) => void;
    },
  ) {
    this.born = options.identity.startedAt ?? Date.now();
    this.phase = options.identity.previous ? "standby" : "active";
    if (options.identity.previous)
      this.assembly = new WorkerCheckpointAssembly({
        session: options.sessionId,
        from: options.identity.previous,
        to: options.identity.token,
      });
  }
  async start() {
    const { db, sessionId } = this.options;
    this.channel = db.channel(`voice-worker:${sessionId}`, {
      config: { private: true, broadcast: { ack: true } },
    });
    this.channel.on("broadcast", { event: "checkpoint" }, ({ payload }) =>
      this.onCheckpoint(payload),
    );
    this.channel.on(
      "broadcast",
      { event: "checkpoint-part" },
      ({ payload }) => {
        if (this.phase !== "standby" || this.prepared) return;
        try {
          const value = this.assembly?.accept(payload);
          if (value) this.onCheckpoint(value);
        } catch {
          this.options.diagnostic?.("checkpoint_part_rejected");
        }
      },
    );
    this.channel.on("broadcast", { event: "receipt" }, ({ payload }) => {
      if (
        this.sealed &&
        payload?.receipt === checkpointReceipt(this.options.key, this.sealed)
      )
        this.receipt = true;
    });
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(
        () => reject(new Error("Worker control subscription unavailable")),
        6000,
      );
      this.channel!.subscribe((status) => {
        this.joined = status === "SUBSCRIBED";
        if (this.joined) {
          clearTimeout(timeout);
          resolve();
        } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          clearTimeout(timeout);
          reject(new Error("Worker control subscription failed"));
        }
      });
    });
    this.timer = setInterval(() => void this.tick(), 500);
  }
  /** Returns true only if this worker must not process this event yet. */
  intercept(event: Event) {
    if (
      event.type === "session.updated" &&
      event.client_event_id === this.providerProbe
    ) {
      this.providerReady = true;
      this.options.diagnostic?.("standby_provider_verified");
    }
    if (this.phase === "active") return false;
    if (this.phase === "retired" || this.phase === "failed") return true;
    if (this.phase === "boundary") {
      if (
        event.type === "session.thinking.appended" &&
        event.client_event_id === this.boundary
      ) {
        this.phase = "checkpoint";
        try {
          this.sealed = sealWorkerCheckpoint(
            this.options.key,
            {
              session: this.options.sessionId,
              from: this.options.identity.token,
              to: this.next!,
              boundary: this.boundary!,
            },
            this.options.capture(),
          );
        } catch {
          this.options.diagnostic?.("checkpoint_capture_or_size_rejected");
          void this.abort();
        }
        return true;
      }
      // Drain all events before the marker into the old state; task timers are paused.
      return false;
    }
    this.enqueue(event);
    return true;
  }
  private enqueue(event: Event) {
    let value = event;
    if (
      event.type === "session.input_audio.append" ||
      event.type === "session.output_audio.delta"
    ) {
      if (!liveAudioActivity(event)) return;
      value = {
        type: "worker.audio_activity",
        direction:
          event.type === "session.input_audio.append" ? "input" : "output",
        at: Date.now(),
      };
      const previous = this.buffer.at(-1);
      if (
        previous?.type === value.type &&
        previous.direction === value.direction
      ) {
        previous.at = value.at;
        return;
      }
    }
    // No reflected audio bytes are retained or transferred.
    const bytes = Buffer.byteLength(JSON.stringify(value));
    if (this.buffer.length >= 2000 || this.bufferBytes + bytes > 1_000_000) {
      this.fail("worker_event_buffer_full");
      return;
    }
    this.buffer.push(value);
    this.bufferBytes += bytes;
  }
  private onCheckpoint(value: unknown) {
    if (this.phase !== "standby" || !this.options.identity.previous) return;
    try {
      const parsed = openWorkerCheckpoint(this.options.key, value, {
        session: this.options.sessionId,
        from: this.options.identity.previous,
        to: this.options.identity.token,
      });
      if (
        this.prepared &&
        this.prepared.envelope.boundary !== parsed.envelope.boundary
      )
        return;
      this.prepared = {
        envelope: parsed.envelope,
        state: parsed.state as State,
      };
    } catch {
      this.options.diagnostic?.("checkpoint_rejected");
    }
  }
  private fail(reason: string) {
    if (this.closed || this.phase === "failed" || this.phase === "retired")
      return;
    this.phase = "failed";
    // Withdraw readiness before retirement can commit to an unusable standby.
    void (async () => {
      let timeout: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([
          this.options.db.rpc("withdraw_live_voice_worker", {
            target_id: this.options.sessionId,
            target_worker: this.options.identity.token,
          }),
          new Promise((_, reject) => {
            timeout = setTimeout(
              () => reject(new Error("Worker withdrawal unavailable")),
              3000,
            );
          }),
        ]);
      } catch {
        /* The stop path independently fences provider close against the current owner. */
      } finally {
        clearTimeout(timeout);
        this.options.fail(reason);
      }
    })();
  }
  private async invoke() {
    const { db, sessionId, identity, key, origin, cookie } = this.options;
    this.next = crypto.randomUUID();
    const result = await db.rpc("prepare_live_voice_worker", {
      target_id: sessionId,
      target_worker: identity.token,
      target_next: this.next,
    });
    if (result.error || result.data !== true) {
      this.next = undefined;
      this.nextAttempt = Date.now() + 5000;
      return;
    }
    this.attemptStarted = Date.now();
    this.attempts++;
    this.options.diagnostic?.("preparing");
    const response = await fetch(
      new URL("/.netlify/functions/voice-supervisor-background", origin),
      {
        method: "POST",
        redirect: "error",
        headers: {
          "Content-Type": "application/json",
          Cookie: typeof cookie === "function" ? cookie() : cookie,
          "x-voice-worker-signature": workerInvocationSignature(
            key,
            sessionId,
            this.next,
            identity.token,
          ),
        },
        body: JSON.stringify({
          id: sessionId,
          renewal: { token: this.next, previous: identity.token },
        }),
        signal: AbortSignal.timeout(8000),
      },
    );
    this.options.diagnostic?.(`invocation_status_${response.status}`);
    if (response.status !== 202) await this.abort();
  }
  private replay(events: Event[]) {
    for (const event of events) this.options.receive(event);
  }
  private async abort() {
    if (this.phase === "retired" || this.closed) return;
    const result = await this.options.db.rpc("abort_live_voice_worker", {
      target_id: this.options.sessionId,
      target_worker: this.options.identity.token,
      target_next: this.next,
    });
    if (result.error) {
      this.fail("worker_transfer_ownership_unknown");
      return;
    }
    if (result.data !== true) {
      // A failed standby may already have withdrawn itself. Resume only
      // after proving that we still own the call and no transfer is pending.
      const owner = await this.options.db
        .from("voice_test_sessions")
        .select("worker_token,standby_token,ended_at,close_requested_at")
        .eq("id", this.options.sessionId)
        .single();
      if (
        owner.error ||
        owner.data?.worker_token !== this.options.identity.token ||
        owner.data?.standby_token !== null ||
        owner.data?.ended_at ||
        owner.data?.close_requested_at
      ) {
        this.fail("worker_transfer_ownership_unknown");
        return;
      }
      this.options.diagnostic?.("standby_already_withdrawn");
    }
    const buffered = this.buffer;
    this.buffer = [];
    this.bufferBytes = 0;
    this.next = undefined;
    this.standbyReady = false;
    this.boundary = undefined;
    this.sealed = undefined;
    this.receipt = false;
    this.phase = "active";
    // Retry within this worker's existing lifetime, with a capped backoff.
    // Three short transport failures must not strand a healthy call for minutes.
    this.nextAttempt =
      Date.now() +
      Math.min(30_000, 5000 * 2 ** Math.min(Math.max(0, this.attempts - 1), 3));
    this.lastSent = 0;
    this.replay(buffered);
    this.options.diagnostic?.("aborted");
  }
  async tick() {
    if (
      this.busy ||
      this.closed ||
      this.phase === "retired" ||
      this.phase === "failed"
    )
      return;
    this.busy = true;
    try {
      const { db, sessionId, identity } = this.options;
      const now = Date.now();
      if (this.phase === "standby") {
        if (now - this.born > 60_000) {
          this.options.diagnostic?.(
            !this.joined
              ? "standby_expired_channel_unavailable"
              : !this.providerReady
                ? "standby_expired_provider_unverified"
                : "standby_expired_checkpoint_uncommitted",
          );
          this.fail("worker_standby_expired");
          return;
        }
        if (this.joined && this.providerReady && !this.readySent) {
          const ready = await db.rpc("ready_live_voice_worker", {
            target_id: sessionId,
            target_worker: identity.token,
          });
          if (ready.error || ready.data !== true) {
            this.fail("worker_standby_rejected");
            return;
          }
          this.readySent = true;
          this.options.diagnostic?.("standby_ready");
        }
        if (!this.prepared) return;
        const index = this.buffer.findIndex(
          (e) =>
            e.type === "session.thinking.appended" &&
            e.client_event_id === this.prepared!.envelope.boundary,
        );
        if (index < 0) return;
        if (now - this.lastSent > 1000 && this.joined) {
          await this.channel!.send({
            type: "broadcast",
            event: "receipt",
            payload: {
              receipt: checkpointReceipt(
                this.options.key,
                this.prepared.envelope,
              ),
            },
          });
          this.lastSent = now;
        }
        const row = await db
          .from("voice_test_sessions")
          .select("worker_token,ended_at,close_requested_at")
          .eq("id", sessionId)
          .single();
        if (row.error) return;
        if (row.data.ended_at || row.data.close_requested_at) {
          this.fail("worker_session_ended");
          return;
        }
        if (row.data.worker_token === identity.token) {
          this.options.restore(this.prepared.state);
          const events = this.buffer.slice(index + 1);
          this.buffer = [];
          this.bufferBytes = 0;
          this.phase = "active";
          this.prepared = undefined;
          this.lastSent = 0;
          this.replay(events);
          this.options.diagnostic?.("activated");
        }
        return;
      }
      if (now - this.born >= 14 * 60_000) {
        this.fail("worker_renewal_failed");
        return;
      }
      if (!this.next) {
        if (
          now - this.born >= (identity.renewAfterMs ?? 9 * 60_000) &&
          now - this.lastBlockedDiagnostic >= 30_000
        ) {
          const blocked = !this.joined
            ? "channel"
            : !this.options.canCheckpoint()
              ? "pending_work"
              : undefined;
          if (blocked) {
            this.options.diagnostic?.(`renewal_blocked_${blocked}`);
            this.lastBlockedDiagnostic = now;
          }
        }
        if (
          now - this.born >= (identity.renewAfterMs ?? 9 * 60_000) &&
          now >= this.nextAttempt &&
          this.joined &&
          this.options.canCheckpoint()
        )
          await this.invoke();
        return;
      }
      if (
        (this.phase === "boundary" || this.phase === "checkpoint") &&
        now - this.frozenAt > 12_000
      ) {
        await this.abort();
        return;
      }
      if (now - this.attemptStarted > 50_000) {
        // A ready standby waiting for speech to finish is not a failed
        // transport attempt. Keep retries available for the next output gap.
        if (
          this.phase === "active" &&
          this.standbyReady &&
          this.options.outputQuiet?.() === false
        )
          this.attempts = Math.max(0, this.attempts - 1);
        await this.abort();
        return;
      }
      if (this.phase === "active") {
        const row = await db
          .from("voice_test_sessions")
          .select("standby_token,standby_ready_at")
          .eq("id", sessionId)
          .eq("worker_token", identity.token)
          .single();
        if (row.error) return;
        this.standbyReady = Boolean(
          row.data.standby_token === this.next && row.data.standby_ready_at,
        );
        if (
          row.data.standby_token === this.next &&
          row.data.standby_ready_at &&
          this.options.canCheckpoint() &&
          (this.options.outputQuiet?.() ?? true)
        ) {
          this.boundary = `worker-boundary:${crypto.randomUUID()}`;
          this.phase = "boundary";
          this.frozenAt = now;
          this.options.send({
            type: "session.thinking.append",
            event_id: this.boundary,
            delegation_id: null,
            // Ordering metadata only: behavioral instructions here can change
            // the model's current spoken turn, even on the thinking channel.
            content: `Application checkpoint ID: ${this.boundary}.`,
          });
          this.options.diagnostic?.("boundary_sent");
        } else if (now - this.lastBlockedDiagnostic >= 30_000) {
          this.options.diagnostic?.(
            !row.data.standby_ready_at
              ? "renewal_waiting_standby"
              : !this.options.canCheckpoint()
                ? "renewal_blocked_pending_work"
                : "renewal_waiting_output_gap",
          );
          this.lastBlockedDiagnostic = now;
        }
      } else if (this.phase === "checkpoint" && this.sealed) {
        if (this.receipt) {
          const commit = await db.rpc("commit_live_voice_worker", {
            target_id: sessionId,
            target_worker: identity.token,
            target_next: this.next,
          });
          if (commit.error) {
            this.fail("worker_commit_unknown");
            return;
          }
          if (commit.data !== true) {
            await this.abort();
            return;
          }
          this.phase = "retired";
          this.options.diagnostic?.("committed");
          this.options.retire();
        } else if (this.joined && now - this.lastSent > 1000) {
          if (this.sealed.data.length <= 190_000) {
            await this.channel!.send({
              type: "broadcast",
              event: "checkpoint",
              payload: this.sealed,
            });
          } else {
            await Promise.all(
              workerCheckpointParts(this.sealed).map((payload) =>
                this.channel!.send({
                  type: "broadcast",
                  event: "checkpoint-part",
                  payload,
                }),
              ),
            );
          }
          this.lastSent = now;
        }
      }
    } catch {
      if (this.phase === "standby") this.fail("worker_standby_failed");
      else if (this.next)
        await this.abort().catch(() => this.fail("worker_transfer_failed"));
    } finally {
      this.busy = false;
    }
  }
  async close() {
    this.closed = true;
    clearInterval(this.timer);
    if (this.channel)
      await this.options.db.removeChannel(this.channel).catch(() => {});
    this.buffer = [];
    this.prepared = undefined;
    this.sealed = undefined;
    this.assembly = undefined;
  }
}
