import { z } from "zod";

const eventSchema = z.strictObject({
  phase: z.enum([
    "caption_arrival",
    "output_caption_arrival",
    "remote_audio_attached",
    "output_playback_started",
    "greeting_trigger_sent",
    "handoff_arrival",
    "durable_sequence_applied",
    "render_opportunity",
    "navigation_applied",
    "session_ended",
  ]),
  elapsedMs: z.number().finite().nonnegative(),
  sequence: z.number().int().nonnegative().optional(),
  providerOffsetMs: z.number().finite().nonnegative().optional(),
  providerEndMs: z.number().finite().nonnegative().optional(),
});

/** Closed metadata only. Never infer which command caused a canvas update. */
export class VoiceTiming {
  private events: z.infer<typeof eventSchema>[] = [];
  private dropped = 0;
  private ended = false;
  private serverSessionId?: string;
  attachSession(id: string) {
    this.serverSessionId = z.uuid().parse(id);
  }
  private start: number;
  constructor(
    readonly id: string,
    private clock = () => performance.now(),
  ) {
    z.uuid().parse(id);
    this.start = clock();
  }
  mark(phase: z.infer<typeof eventSchema>["phase"], details: unknown = {}) {
    if (this.ended) return false;
    const event = eventSchema.parse({
      ...(details as object),
      phase,
      elapsedMs: this.clock() - this.start,
    });
    if (this.events.length === 256) {
      this.events.shift();
      this.dropped++;
    }
    this.events.push(event);
    if (phase === "session_ended") this.ended = true;
    return true;
  }
  export() {
    return {
      version: 4,
      localSessionId: this.id,
      serverSessionId: this.serverSessionId,
      clock: "browser_monotonic",
      limits: [
        "Handoff arrival marks browser receipt of native delegation, not executor start; providerOffsetMs uses the separate provider timeline.",
        "Caption arrival is a speech-end proxy, not acoustic utterance end.",
        "Provider end_ms uses a separate clock; do not subtract it from browser timings.",
        "Render opportunity is after React commit and two animation frames, not proof of painted pixels.",
        "Canonical sequence events may include human or other participant edits; correlate with server transactions before attributing.",
        "Navigation has no durable canvas update and is measured separately.",
      ],
      dropped: this.dropped,
      events: this.events.map((e) => ({ ...e })),
    };
  }
}

// One latest trial per browser tab, with no transcript or audio. Reading a saved
// record never resumes its monotonic clock after a reload.
const storageKey = "thinking-canvas.voice-timing.v1";
const maxAgeMs = 24 * 60 * 60 * 1000;
const storedSchema = z.strictObject({
  version: z.literal(1),
  canvasId: z.string().min(1).max(128),
  ownerId: z.string().min(1).max(128),
  savedAtMs: z.number().finite().nonnegative(),
  localSessionId: z.uuid(),
  serverSessionId: z.uuid().optional(),
  dropped: z.number().int().nonnegative(),
  events: z.array(eventSchema).max(256),
});
let current:
  | { canvasId: string; ownerId: string; timing: VoiceTiming; saved: boolean }
  | undefined;
function saveCurrent() {
  if (!current) return;
  current.saved = false;
  try {
    const record = current.timing.export();
    const stored = storedSchema.parse({
      version: 1,
      canvasId: current.canvasId,
      ownerId: current.ownerId,
      savedAtMs: Date.now(),
      localSessionId: record.localSessionId,
      serverSessionId: record.serverSessionId,
      dropped: record.dropped,
      events: record.events,
    });
    window.sessionStorage.setItem(storageKey, JSON.stringify(stored));
    current.saved = true;
  } catch {
    // Storage denial/quota must not affect voice, execution or synchronization.
  }
}
export function beginVoiceTiming(
  canvasId: string,
  id: string,
  ownerId: string,
) {
  current = { canvasId, ownerId, timing: new VoiceTiming(id), saved: false };
  saveCurrent();
}
export function markVoiceTiming(
  canvasId: string,
  phase: Parameters<VoiceTiming["mark"]>[0],
  details: unknown = {},
) {
  try {
    if (current?.canvasId === canvasId) {
      if (current.timing.mark(phase, details)) saveCurrent();
    }
  } catch {
    /* Invalid metadata is omitted. */
  }
}
export function voiceTimingRecord(canvasId: string, ownerId: string) {
  if (current?.canvasId === canvasId && current.ownerId === ownerId) {
    const record = current.timing.export();
    return {
      ...record,
      retention: current.saved
        ? ("saved_in_this_tab" as const)
        : ("memory_only" as const),
      captureState: record.events.some((e) => e.phase === "session_ended")
        ? ("ended" as const)
        : ("active" as const),
    };
  }
  try {
    const raw = window.sessionStorage.getItem(storageKey);
    if (!raw || raw.length > 65536) return null;
    const parsed = storedSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) return null;
    const stored = parsed.data;
    if (stored.canvasId !== canvasId || stored.ownerId !== ownerId) return null;
    const age = Date.now() - stored.savedAtMs;
    if (age < 0 || age > maxAgeMs) {
      window.sessionStorage.removeItem(storageKey);
      return null;
    }
    if (
      stored.events.some(
        (e, i) => i > 0 && e.elapsedMs < stored.events[i - 1].elapsedMs,
      )
    )
      return null;
    const metadata = new VoiceTiming(stored.localSessionId).export();
    return {
      ...metadata,
      serverSessionId: stored.serverSessionId,
      dropped: stored.dropped,
      events: stored.events,
      retention: "restored_after_refresh" as const,
      captureState: stored.events.some((e) => e.phase === "session_ended")
        ? ("ended" as const)
        : ("interrupted_by_refresh" as const),
    };
  } catch {
    return null;
  }
}
export function clearVoiceTiming(canvasId: string, ownerId: string) {
  if (current?.canvasId === canvasId && current.ownerId === ownerId)
    current = undefined;
  try {
    const raw = window.sessionStorage.getItem(storageKey);
    const stored = raw && storedSchema.safeParse(JSON.parse(raw));
    if (
      stored &&
      stored.success &&
      stored.data.canvasId === canvasId &&
      stored.data.ownerId === ownerId
    )
      window.sessionStorage.removeItem(storageKey);
  } catch {
    /* No timing data is needed for application work. */
  }
}
export function attachVoiceTimingSession(canvasId: string, id: string) {
  try {
    if (current?.canvasId === canvasId) {
      current.timing.attachSession(id);
      saveCurrent();
    }
  } catch {
    /* Omit invalid identity. */
  }
}
