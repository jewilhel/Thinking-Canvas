import { z } from "zod";

const phase = z.enum([
  "input_audio_activity",
  "output_audio_activity",
  "input_caption_arrival",
  "output_caption_arrival",
  "handoff_received",
  "native_decision_requested",
  "native_decision_completed",
  "execution_started",
  "result_queued",
  "capture_ended",
  "startup_probe_sent",
  "greeting_trigger_claimed",
  "greeting_trigger_sent",
  "greeting_trigger_suppressed",
  "greeting_state_restored",
  "worker_boundary_sent",
  "worker_activated",
]);
const timingEvent = z.strictObject({
  phase,
  elapsedMs: z.number().finite().nonnegative(),
  lastActivityElapsedMs: z.number().finite().nonnegative().optional(),
  handoffIndex: z.number().int().positive().optional(),
});
type Event = z.infer<typeof timingEvent>;
/** Server arrival metadata only: audio spans are NOT speaker playback or acoustic endpoints. */
export class LiveHandoffTiming {
  private start: number;
  private events: Event[] = [];
  private activeAudio = new Map<"input" | "output", Event>();
  private handoffs = new Map<string, number>();
  private ended = false;
  private dropped = 0;
  private continuity: Event[] = [];
  constructor(private clock = () => performance.now()) {
    this.start = clock();
  }
  exportWorkerState() {
    return {
      continuity: this.continuity,
      wallAt: Date.now(),
      elapsedMs: this.clock() - this.start,
      events: this.events,
      handoffs: [...this.handoffs],
      ended: this.ended,
      dropped: this.dropped,
      active: [...this.activeAudio].map(
        ([direction, event]) =>
          [direction, this.events.indexOf(event)] as const,
      ),
    };
  }
  restoreWorkerState(
    state: Omit<
      ReturnType<LiveHandoffTiming["exportWorkerState"]>,
      "continuity"
    > & { continuity?: Event[] },
  ) {
    this.start =
      this.clock() - state.elapsedMs - Math.max(0, Date.now() - state.wallAt);
    this.continuity = state.continuity ?? [];
    this.events = state.events;
    this.handoffs = new Map(state.handoffs);
    this.ended = state.ended;
    this.dropped = state.dropped;
    this.activeAudio = new Map(
      state.active.flatMap(([direction, index]) =>
        state.events[index] ? [[direction, state.events[index]] as const] : [],
      ),
    );
  }
  private add(event: Event) {
    timingEvent.parse(event);
    if (
      [
        "startup_probe_sent",
        "greeting_trigger_claimed",
        "greeting_trigger_sent",
        "greeting_trigger_suppressed",
        "greeting_state_restored",
        "worker_boundary_sent",
        "worker_activated",
      ].includes(event.phase)
    ) {
      if (this.continuity.length === 64) this.continuity.shift();
      this.continuity.push(event);
    }
    if (this.events.length === 256) {
      this.events.shift();
      this.dropped++;
    }
    this.events.push(event);
  }
  mark(value: z.infer<typeof phase>, handoffId?: string) {
    if (this.ended) return;
    const elapsedMs = this.clock() - this.start;
    let handoffIndex: number | undefined;
    if (handoffId !== undefined) {
      if (!this.handoffs.has(handoffId)) {
        if (this.handoffs.size >= 100) return;
        this.handoffs.set(handoffId, this.handoffs.size + 1);
      }
      handoffIndex = this.handoffs.get(handoffId);
    }
    this.add({
      phase: value,
      elapsedMs,
      ...(handoffIndex ? { handoffIndex } : {}),
    });
    if (value === "capture_ended") this.ended = true;
  }
  audio(direction: "input" | "output", nonSilent: boolean) {
    if (this.ended || !nonSilent) return;
    const now = this.clock() - this.start;
    const previous = this.activeAudio.get(direction);
    // Group non-silent provider packets separated by <=300ms. Gaps may occur within speech.
    if (previous && now - previous.lastActivityElapsedMs! <= 300) {
      previous.lastActivityElapsedMs = now;
    } else {
      const event: Event = {
        phase:
          direction === "input"
            ? "input_audio_activity"
            : "output_audio_activity",
        elapsedMs: now,
        lastActivityElapsedMs: now,
      };
      this.add(event);
      this.activeAudio.set(direction, event);
    }
  }
  export() {
    return {
      version: 1,
      clock: "supervisor_monotonic",
      audioGapMs: 300,
      continuity: this.continuity.map((event) => ({ ...event })),
      dropped: this.dropped,
      limits: [
        "Audio spans mark server arrival of non-silent provider packets, not actual acoustic endpoints or speaker playback.",
        "Caption and audio events may be delayed independently; do not subtract browser and server clock values.",
        "Gaps over 300ms split spans and may occur inside a spoken turn.",
      ],
      events: this.events.map((event) => ({ ...event })),
    };
  }
}
