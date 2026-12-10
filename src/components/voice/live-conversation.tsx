"use client";
import {
  conversationElapsedSeconds,
  formatConversationElapsed,
} from "@/voice/session-elapsed";
import { CustomVoiceControls } from "./custom-voice-controls";
import type { VoiceCanvasView } from "@/voice/canvas-view";

import {
  beginVoiceTiming,
  markVoiceTiming,
  voiceTimingRecord,
  attachVoiceTimingSession,
  clearVoiceTiming,
} from "@/voice/voice-timing";
import {
  subscribeVoiceTaskFailures,
  taskFailureMessage,
  taskAccessLostMessage,
} from "@/voice/task-failure-notices";
import styles from "./voice-settings.module.css";
import {
  hasVoiceConsent,
  rememberVoiceConsent,
} from "@/voice/microphone-consent";
import { useEffect, useRef, useState } from "react";
import { useSavedVoiceSettings } from "@/voice/use-saved-voice-settings";
import { createPortal } from "react-dom";
import { Button } from "@/components/ui/button";
import { WorkspacePanel } from "@/components/canvas/workspace-panel";
import { VoiceControlButton } from "./voice-control-button";
import {
  DEFAULT_LIVE_SETTINGS,
  LIVE_MODEL,
  liveSettingsSchema,
} from "@/voice/live-protocol";
import { ConnectionRingback } from "@/voice/connection-ringback";
import { connectLiveVoice } from "@/voice/live-webrtc";
import type { SupervisedVoice } from "@/voice/live-webrtc";
import { LiveTranscript } from "@/voice/live-transcript";
import {
  availableTranscriptText,
  emptyTranscript,
  type ConversationTranscript,
} from "@/voice/conversation-transcript";
import {
  readVoiceRecords,
  parseVoicePresets,
  voiceStorageKeys,
} from "@/voice/voice-test-record";
import { z } from "zod";
import { useVoiceAvailability } from "@/voice/use-voice-availability";
const recordSchema = z.strictObject({
  version: z.literal(2),
  id: z.string(),
  model: z.literal(LIVE_MODEL),
  build: z.string(),
  startedAt: z.string(),
  endedAt: z.string().optional(),
  sessionId: z.uuid().optional(),
  requested: liveSettingsSchema,
  voiceLabel: z.string().max(60).optional(),
  voiceSource: z.enum(["script", "settings"]).optional(),
  effective: z
    .object({ model: z.string(), voice: z.string().optional() })
    .optional(),
  reason: z.string().optional(),
  seconds: z.number().optional(),
  connectionMs: z.number().nonnegative().optional(),
  reconnectMs: z.array(z.number().nonnegative()).max(20).optional(),
  chargedCents: z.number().optional(),
  voiceUnits: z.number().nonnegative().optional(),
  backendUnits: z.number().nonnegative().optional(),
  finalUsage: z.boolean().optional(),
  notes: z.string().max(4000),
});
type Run = z.infer<typeof recordSchema>;
const presetSchema = z.strictObject({
  name: z.string().min(1).max(80),
  version: z.literal(2),
  settings: liveSettingsSchema,
});
type Preset = z.infer<typeof presetSchema>;
function connectionFailureMessage(failure: unknown): string {
  const name =
    failure && typeof failure === "object" && "name" in failure
      ? failure.name
      : undefined;
  switch (name) {
    case "NotAllowedError":
      return "Microphone access was denied. Allow it in your browser and try again, or keep using typed comments.";
    case "NotFoundError":
      return "No microphone is available. Connect one and try again, or keep using typed comments.";
    case "NotReadableError":
      return "The microphone is unavailable or in use. Try again after checking it, or keep using typed comments.";
    default:
      return failure instanceof Error
        ? failure.message
        : "Voice connection failed. You can keep using typed comments.";
  }
}
function exportJson(name: string, value: unknown) {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(value, null, 2)], { type: "application/json" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export function LiveVoice({
  canvasId,
  userId,
  controlTarget,
  canSaveTranscript,
  onSaveTranscript,
  selectedObjectIds = [],
  canvasView,
  canvasSequence = 0,
}: {
  canvasId: string;
  userId: string;
  controlTarget: HTMLElement | null;
  canSaveTranscript: boolean;
  onSaveTranscript: (text: string) => void;
  selectedObjectIds?: string[];
  canvasView?: VoiceCanvasView;
  canvasSequence?: number;
}) {
  const legacyKeys = voiceStorageKeys(userId, canvasId),
    recordsKey = `${legacyKeys.records}:live:v2`,
    presetsKey = `${legacyKeys.presets}:live:v2`;
  const {
    draft,
    setDraft,
    defaultVoice,
    ready: settingsReady,
    notice: settingsNotice,
    retry: retrySettings,
  } = useSavedVoiceSettings(userId, canvasId);
  const [panel, setPanel] = useState(false),
    [consent, setConsent] = useState(false),
    [invoker, setInvoker] = useState<HTMLButtonElement | null>(null);
  const [status, setStatus] = useState("Ended"),
    [muted, setMuted] = useState(false),
    [error, setError] = useState("");
  const {
    availability,
    check: checkAvailability,
    renewPreviewAccess,
    accessError,
    setAccessError,
  } = useVoiceAvailability(canvasId);
  const startingCheck = useRef(false);
  const preflightVersion = useRef<object>({});
  const ringback = useRef<ConnectionRingback | null>(null);
  const startRingback = () => {
    if (draft.connectionTone)
      (ringback.current ??= new ConnectionRingback()).start();
  };
  useEffect(() => {
    if (!draft.connectionTone) ringback.current?.stop();
  }, [draft.connectionTone]);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const conversationStart = useRef<string | undefined>(undefined);
  const [windingDown, setWindingDown] = useState(false);
  const wrapUp = useRef<number | null>(null);
  const [untimedConversation, setUntimedConversation] = useState(false);
  const [remaining, setRemaining] = useState(600),
    [captions, setCaptions] = useState(false);
  const [transcript, setTranscript] =
      useState<ConversationTranscript>(emptyTranscript),
    [preview, setPreview] = useState<string | null>(null),
    [saved, setSaved] = useState("");
  const [, refreshTiming] = useState(0);
  const latestTiming = panel ? voiceTimingRecord(canvasId, userId) : null;
  const [timingPreview, setTimingPreview] = useState<string | null>(null);
  const [captionSessions, setCaptionSessions] = useState<
    { id: string; startedAt: string }[]
  >([]);
  const [selectedSession, setSelectedSession] = useState("");
  const selectedSessionRef = useRef("");
  const endedGeneration = useRef("");
  const seenWorkerFailure = useRef("");
  const staleWorkerCleanup = useRef(
    new Map<string, { attempts: number; at: number }>(),
  );
  const [records, setRecords] = useState<Run[]>(() => {
    try {
      return z
        .array(recordSchema)
        .max(20)
        .parse(JSON.parse(localStorage.getItem(recordsKey) ?? "[]"));
    } catch {
      return [];
    }
  });
  const [presets, setPresets] = useState<Preset[]>(() => {
    try {
      return z
        .array(presetSchema)
        .max(20)
        .parse(JSON.parse(localStorage.getItem(presetsKey) ?? "[]"));
    } catch {
      return [];
    }
  });
  const [handoffFlash, setHandoffFlash] = useState(0);
  const seenHandoffs = useRef(new Set<string>());
  useEffect(() => {
    if (!handoffFlash) return;
    const timer = setTimeout(() => setHandoffFlash(0), 3000);
    return () => clearTimeout(timer);
  }, [handoffFlash]);
  const [backendPending, setBackendPending] = useState(false);
  const [taskNotice, setTaskNotice] = useState("");
  const [taskFailure, setTaskFailure] = useState("");
  const seenTaskFailure = useRef("");
  const [idleWarningAt, setIdleWarningAt] = useState<string | null>(null);
  const [presetName, setPresetName] = useState("");
  const connection = useRef<SupervisedVoice | null>(null),
    abort = useRef<AbortController | null>(null),
    accumulator = useRef(new LiveTranscript()),
    generation = useRef("");
  const timing = useRef<{
    connectingAt: number | null;
    reconnectingAt: number | null;
  }>({ connectingAt: null, reconnectingAt: null });
  const recordsRef = useRef(records),
    runId = useRef<string | null>(null),
    sessionId = useRef<string | null>(null),
    offset = useRef(0),
    limit = useRef(0),
    mounted = useRef(true);
  const sessionVoiceRun = records.find((run) => run.id === runId.current);
  const selectionWrites = useRef(Promise.resolve());
  const selectedIdsKey = JSON.stringify(selectedObjectIds.slice(0, 100));
  const reconnecting = status === "Reconnecting",
    active = status === "Connected" || reconnecting,
    connecting = status === "Connecting";
  const viewKey = JSON.stringify(canvasView ?? null);
  const viewWrites = useRef(Promise.resolve());
  const viewRevision = useRef(0);
  const viewIdentity = useRef({ id: "", key: "", revision: 0 });
  useEffect(() => {
    if (!active || !sessionId.current || viewKey === "null") return;
    const id = sessionId.current;
    if (
      viewIdentity.current.id !== id ||
      viewIdentity.current.key !== viewKey
    ) {
      viewIdentity.current = {
        id,
        key: viewKey,
        revision: ++viewRevision.current,
      };
    }
    const revision = viewIdentity.current.revision;
    let cancelled = false;
    const sync = () => {
      viewWrites.current = viewWrites.current
        .catch(() => {})
        .then(async () => {
          if (cancelled || sessionId.current !== id) return;
          const response = await fetch(`/api/canvases/${canvasId}/voice`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              id,
              canvasView: JSON.parse(viewKey),
              viewRevision: revision,
            }),
            signal: AbortSignal.timeout(10000),
          });
          if (response.status === 410) {
            if (!cancelled && sessionId.current === id)
              finishRef.current("Provider session ended");
            return;
          }
          if (response.status === 401 || response.status === 403) {
            if (!cancelled && sessionId.current === id) {
              const failure = await response.json().catch(() => null);
              if (cancelled || sessionId.current !== id) return;
              setError(
                failure?.error === "voice_origin_rejected"
                  ? "The canvas view connection was rejected, so voice has stopped. Please reopen this preview and start a fresh session."
                  : taskAccessLostMessage,
              );
              finishRef.current("Canvas access lost");
            }
            return;
          }
          if (!response.ok) throw new Error("View sync unavailable");
          if (!cancelled && sessionId.current === id)
            setTaskNotice((current) =>
              current ===
              "The current canvas view could not be synced. Pause visible-note instructions until it reconnects."
                ? ""
                : current,
            );
        })
        .catch(() => {
          if (!cancelled && sessionId.current === id)
            setTaskNotice(
              "The current canvas view could not be synced. Pause visible-note instructions until it reconnects.",
            );
        });
    };
    const timer = setTimeout(sync, 400);
    const retry = setInterval(sync, 5000);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      clearInterval(retry);
    };
  }, [active, canvasId, viewKey, canvasSequence]);

  useEffect(() => {
    const id = sessionId.current;
    if (!active || !id) return;
    // Serialize updates so a slower earlier selection cannot overwrite a newer one.
    selectionWrites.current = selectionWrites.current
      .catch(() => {})
      .then(async () => {
        if (sessionId.current !== id) return;
        const response = await fetch(`/api/canvases/${canvasId}/voice`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            id,
            selectedObjectIds: JSON.parse(selectedIdsKey),
          }),
          signal: AbortSignal.timeout(10000),
        });
        if (!response.ok) throw new Error("Selection sync failed");
      })
      .catch(() => {
        if (sessionId.current === id)
          setTaskNotice(
            "Canvas selection could not be shared with voice. Please name the object until it reconnects.",
          );
      });
  }, [active, canvasId, selectedIdsKey]);
  useEffect(
    () =>
      subscribeVoiceTaskFailures((noticeCanvasId, notice) => {
        if (
          !active ||
          noticeCanvasId !== canvasId ||
          notice.sessionId !== sessionId.current
        )
          return;
        if (notice.reason === "access_lost") {
          // The worker closes the provider; peer-visible notices only explain it.
          setError(taskAccessLostMessage);
        } else setTaskFailure(taskFailureMessage);
      }),
    [active, canvasId],
  );
  const persist = (next: Run[]) => {
    const safe = z.array(recordSchema).max(20).parse(next.slice(0, 20));
    recordsRef.current = safe;
    setRecords(safe);
    try {
      localStorage.setItem(recordsKey, JSON.stringify(safe));
    } catch {
      setError("Test records could not be saved in this browser.");
    }
  };
  const updateRun = (changes: Partial<Run>) =>
    persist(
      recordsRef.current.map((r) =>
        r.id === runId.current ? { ...r, ...changes } : r,
      ),
    );
  const finish = (reason = "User ended session") => {
    ringback.current?.stop();
    if (endedGeneration.current === generation.current) return;
    endedGeneration.current = generation.current;
    connection.current?.close();
    connection.current = null;
    abort.current?.abort();
    abort.current = null;
    markVoiceTiming(canvasId, "session_ended");
    setHandoffFlash(0);
    setStatus("Ended");
    setMuted(false);
    updateRun({ endedAt: new Date().toISOString(), reason });
  };
  const finishRef = useRef(finish);
  useEffect(() => {
    finishRef.current = finish;
  });
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      preflightVersion.current = {};
      ringback.current?.stop();
      connection.current?.close();
      abort.current?.abort();
    };
  }, [canvasId]);
  useEffect(() => {
    if (!active) return;
    const tick = () => {
      setElapsedSeconds(
        conversationElapsedSeconds(conversationStart.current) ?? 0,
      );
      const seconds = Math.max(
        0,
        Math.ceil((limit.current - Date.now()) / 1000),
      );
      const goodbye = wrapUp.current !== null && Date.now() >= wrapUp.current;
      setWindingDown(goodbye);
      setRemaining(
        goodbye || wrapUp.current === null
          ? seconds
          : Math.max(0, Math.ceil((wrapUp.current - Date.now()) / 1000)),
      );
      if (!seconds)
        finishRef.current(
          untimedConversation
            ? "Provider session expired"
            : "Session time limit",
        );
    };
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [active, untimedConversation]);
  useEffect(() => {
    let disposed = false,
      checking = false;
    const check = async () => {
      if (checking) return;
      checking = true;
      try {
        for (const record of recordsRef.current
          .filter((r) => r.sessionId && r.chargedCents === undefined)
          .slice(0, 3)) {
          const response = await fetch(
            `/api/canvases/${canvasId}/voice?id=${record.sessionId}`,
          );
          if (!response.ok || disposed) continue;
          const data = await response.json();
          if (disposed) return;
          if (data.reason === "worker_supervision_lost" && !data.settled) {
            const previous = staleWorkerCleanup.current.get(record.sessionId!);
            if (
              (!previous || previous.attempts < 3) &&
              (!previous || Date.now() - previous.at >= 10_000)
            ) {
              staleWorkerCleanup.current.set(record.sessionId!, {
                attempts: (previous?.attempts ?? 0) + 1,
                at: Date.now(),
              });
              // The authenticated DELETE independently checks ownership and a
              // stale heartbeat before hanging up the already-failed session.
              await fetch(
                `/api/canvases/${canvasId}/voice?id=${record.sessionId}`,
                {
                  method: "DELETE",
                  keepalive: true,
                },
              ).catch(() => undefined);
              if (disposed) return;
            }
          }
          if (record.sessionId === sessionId.current) {
            setIdleWarningAt(data.idleWarningAt ?? null);
            setBackendPending(Boolean(data.backendPending));
            if (
              typeof data.failedTaskId === "string" &&
              data.failedTaskId !== seenTaskFailure.current
            ) {
              seenTaskFailure.current = data.failedTaskId;
              setTaskFailure(taskFailureMessage);
            }
            if (data.taskStatus === "completed")
              setTaskNotice(
                "Canvas request completed. See Comments for the result.",
              );
            if (data.taskStatus === "failed")
              setTaskNotice(
                "Canvas request failed. Check Comments before retrying.",
              );
            if (data.taskStatus === "cancelled")
              setTaskNotice("Voice task cancelled.");
            if (
              data.ended &&
              typeof data.reason === "string" &&
              data.reason.startsWith("worker_") &&
              seenWorkerFailure.current !== record.sessionId
            ) {
              seenWorkerFailure.current = record.sessionId!;
              setError(
                "Voice stopped because its background connection could not be renewed. Start a fresh session to continue; this session’s captions remain in Voice settings.",
              );
            }
            if (data.ended && connection.current)
              finishRef.current(data.reason ?? "Provider session ended");
          }
          if (
            data.settled &&
            typeof data.chargedCents === "number" &&
            typeof data.finalUsage === "boolean"
          ) {
            const next = recordsRef.current.map((r) =>
              r.id === record.id
                ? {
                    ...r,
                    chargedCents: data.chargedCents,
                    voiceUnits: data.voiceUnits,
                    backendUnits: data.backendUnits,
                    finalUsage: data.finalUsage,
                    reason:
                      typeof data.reason === "string" ? data.reason : "Ended",
                  }
                : r,
            );
            const safe = z.array(recordSchema).max(20).parse(next);
            recordsRef.current = safe;
            setRecords(safe);
            localStorage.setItem(recordsKey, JSON.stringify(safe));
          }
        }
      } catch {
        /* Unavailable final accounting stays pending. */
      } finally {
        checking = false;
      }
    };
    void check();
    const timer = setInterval(check, 2000);
    return () => {
      disposed = true;
      clearInterval(timer);
    };
  }, [canvasId, recordsKey, status, records.length]);
  const start = async (restartOf?: string) => {
    if (abort.current) return;
    if (!settingsReady) {
      ringback.current?.stop();
      setError("Wait for saved voice settings to load before starting.");
      return;
    }
    const settings = liveSettingsSchema.safeParse(draft);
    if (!settings.success) {
      ringback.current?.stop();
      setError("Check the voice settings before starting.");
      return;
    }
    setConsent(false);
    setError("");
    sessionId.current = null;
    startRingback();
    setStatus("Connecting");
    setWindingDown(false);
    setMuted(false);
    setBackendPending(false);
    setTaskNotice("");
    setTaskFailure("");
    seenTaskFailure.current = "";
    setIdleWarningAt(null);
    const controller = new AbortController();
    abort.current = controller;
    const previousSession = captionSessions.find(
      (session) => accumulator.current.snapshot(session.id).turns.length > 0,
    );
    const previousSnapshot = previousSession
      ? accumulator.current.snapshot(previousSession.id)
      : null;
    const previousConversation =
      previousSession && previousSnapshot
        ? {
            ...previousSession,
            text: availableTranscriptText(previousSnapshot),
            gaps: previousSnapshot.gaps,
          }
        : undefined;
    const id = crypto.randomUUID();
    setTimingPreview(null);
    setHandoffFlash(0);
    seenHandoffs.current.clear();
    beginVoiceTiming(canvasId, id, userId);
    runId.current = id;
    generation.current = id;
    timing.current = { connectingAt: null, reconnectingAt: null };
    offset.current = Date.now();
    selectedSessionRef.current = id;
    setSelectedSession(id);
    setCaptionSessions((sessions) => [
      { id, startedAt: new Date(offset.current).toISOString() },
      ...sessions,
    ]);
    setTranscript(accumulator.current.snapshot(id));
    persist([
      {
        version: 2,
        id,
        model: LIVE_MODEL,
        build: availability.build ?? "unknown",
        startedAt: new Date().toISOString(),
        requested: settings.data,
        notes: "",
      },
      ...recordsRef.current,
    ]);
    try {
      const result = await connectLiveVoice(
        canvasId,
        settings.data,
        (value) => {
          if (
            generation.current !== id ||
            !value ||
            typeof value !== "object" ||
            !("type" in value)
          )
            return;
          const event = value as {
            type: string;
            reason?: string;
            session?: {
              model?: string;
              audio?: { output?: { voice?: string | { id: string } } };
            };
            usage?: { seconds?: number };
          };
          if (event.type === "session.delegation.created") {
            const handoff = z
              .object({
                delegation: z.object({
                  id: z.string().min(1).max(512),
                  type: z.literal("delegation"),
                  target: z.enum(["client", "decisions"]),
                }),
                offset_ms: z.number().finite().nonnegative(),
              })
              .safeParse(value);
            if (
              handoff.success &&
              !seenHandoffs.current.has(handoff.data.delegation.id) &&
              seenHandoffs.current.size < 100
            ) {
              seenHandoffs.current.add(handoff.data.delegation.id);
              markVoiceTiming(canvasId, "handoff_arrival", {
                providerOffsetMs: handoff.data.offset_ms,
              });
              setHandoffFlash(seenHandoffs.current.size);
            }
          }
          if (event.type === "session.input_transcript.delta") {
            const endMs = (value as { end_ms?: unknown }).end_ms;
            markVoiceTiming(canvasId, "caption_arrival", {
              ...(typeof endMs === "number" &&
              Number.isFinite(endMs) &&
              endMs >= 0
                ? { providerEndMs: endMs }
                : {}),
            });
          }
          if (event.type === "session.output_transcript.delta")
            markVoiceTiming(canvasId, "output_caption_arrival");
          if (event.type === "playback.remote_attached")
            markVoiceTiming(canvasId, "remote_audio_attached");
          if (event.type === "playback.started") {
            ringback.current?.stop();
            markVoiceTiming(canvasId, "output_playback_started");
          }
          if (event.type === "greeting.requested") {
            ringback.current?.stop();
            markVoiceTiming(canvasId, "greeting_trigger_sent");
          }
          accumulator.current.append(value, id, offset.current);
          if (selectedSessionRef.current === id)
            setTranscript(accumulator.current.snapshot(id));
          if (
            event.type === "session.started" &&
            event.session?.model === LIVE_MODEL
          )
            updateRun({
              effective: {
                model: event.session?.model ?? LIVE_MODEL,
                voice:
                  (typeof event.session?.audio?.output?.voice === "string"
                    ? event.session.audio.output.voice
                    : undefined) ??
                  recordsRef.current.find((run) => run.id === id)?.effective
                    ?.voice,
              },
            });
          if (event.type === "session.closed") {
            if (typeof event.usage?.seconds === "number")
              updateRun({ seconds: event.usage.seconds });
            finishRef.current(
              event.reason === "close_requested"
                ? "Session ended"
                : "Provider session closed",
            );
          }
          if (event.type === "error") {
            setError(
              "Voice disconnected unexpectedly. Start a new session to continue; this session's captions remain in Voice settings.",
            );
            finishRef.current("Voice provider error");
          }
          if (event.type === "playback.blocked")
            setError(
              "Audio playback was blocked by the browser. End and restart voice.",
            );
          if (event.type === "microphone.unavailable") {
            setError(
              "Your microphone disconnected. You can keep working through typed comments, or reconnect your microphone and start voice again.",
            );
            finishRef.current("Microphone disconnected");
          }
        },
        (state) => {
          if (generation.current !== id) return;
          if (state === "connecting")
            timing.current.connectingAt = performance.now();
          if (state === "disconnected" && connection.current) {
            timing.current.reconnectingAt ??= performance.now();
            setStatus("Reconnecting");
          }
          if (state === "connected") ringback.current?.stop();
          if (state === "connected" && connection.current) {
            if (timing.current.reconnectingAt !== null) {
              const previous = recordsRef.current.find((run) => run.id === id);
              updateRun({
                reconnectMs: [
                  ...(previous?.reconnectMs ?? []),
                  Math.round(performance.now() - timing.current.reconnectingAt),
                ].slice(-20),
              });
              timing.current.reconnectingAt = null;
            }
            setStatus("Connected");
          }
          if (state === "failed" || state === "closed")
            finishRef.current("Voice connection ended");
        },
        controller.signal,
        restartOf,
        restartOf ? previousConversation?.text.slice(-1500) : undefined,
        undefined,
        previousConversation,
        selectedObjectIds.slice(0, 100),
        canvasView,
      );
      if (controller.signal.aborted) {
        result.close();
        return;
      }
      ringback.current?.stop();
      attachVoiceTimingSession(canvasId, result.id);
      connection.current = result;
      sessionId.current = result.id;
      updateRun({
        sessionId: result.id,
        effective: { model: result.model, voice: result.voice ?? draft.voice },
        voiceSource: result.voiceSource ?? "settings",
        ...(result.voiceLabel ? { voiceLabel: result.voiceLabel } : {}),
        ...(timing.current.connectingAt === null
          ? {}
          : {
              connectionMs: Math.round(
                performance.now() - timing.current.connectingAt,
              ),
            }),
      });
      conversationStart.current = result.startedAt ?? new Date().toISOString();
      setElapsedSeconds(
        conversationElapsedSeconds(conversationStart.current) ?? 0,
      );
      limit.current = Date.parse(result.expiresAt);
      wrapUp.current = result.wrapUpAt ? Date.parse(result.wrapUpAt) : null;
      setUntimedConversation(result.renewable === true && !result.wrapUpAt);
      setStatus("Connected");
    } catch (failure) {
      const failed = z
        .object({ sessionId: z.uuid() })
        .safeParse(failure instanceof Error ? failure.cause : null);
      if (failed.success) {
        sessionId.current = failed.data.sessionId;
        updateRun({ sessionId: failed.data.sessionId });
      }
      if (!controller.signal.aborted)
        setError(connectionFailureMessage(failure));
      finishRef.current("Connection failed");
    }
  };
  const selectedCaptionSession = captionSessions.find(
    (session) => session.id === selectedSession,
  );
  const sessionLabel = selectedCaptionSession
    ? new Date(selectedCaptionSession.startedAt).toLocaleString()
    : "";
  const text = availableTranscriptText(transcript);
  const documentText = text
    ? `Voice conversation — ${sessionLabel}\n\n${text}`
    : "";
  return (
    <>
      {controlTarget &&
        createPortal(
          <VoiceControlButton
            active={active}
            connecting={connecting}
            reconnecting={reconnecting}
            muted={muted}
            status={status}
            elapsedSeconds={elapsedSeconds}
            settingsOpen={panel}
            onSettings={(button) => {
              setInvoker(button);
              setPanel(true);
            }}
            onAction={async (button) => {
              setInvoker(button);
              if (active || connecting) {
                finish();
                return;
              }
              if (startingCheck.current) {
                preflightVersion.current = {};
                startingCheck.current = false;
                ringback.current?.stop();
                return;
              }
              const attempt = (preflightVersion.current = {});
              let handedToStart = false;
              startingCheck.current = true;
              if (settingsReady && hasVoiceConsent(userId)) startRingback();
              setAccessError("");
              try {
                const current = availability.needsPreviewAccess
                  ? await renewPreviewAccess()
                  : await checkAvailability();
                if (!mounted.current || attempt !== preflightVersion.current)
                  return;
                if (current.enabled) {
                  setPanel(false);
                  if (hasVoiceConsent(userId)) {
                    handedToStart = true;
                    await start();
                  } else setConsent(true);
                } else {
                  setAccessError(current.reason ?? "Voice unavailable.");
                }
              } catch {
                if (attempt === preflightVersion.current)
                  setAccessError(
                    "Voice connection check failed. Please try again.",
                  );
              } finally {
                if (attempt === preflightVersion.current) {
                  startingCheck.current = false;
                  if (!handedToStart) ringback.current?.stop();
                }
              }
            }}
          />,
          controlTarget,
        )}
      {active && handoffFlash > 0 && (
        <div
          role="status"
          className="pointer-events-none fixed right-6 bottom-28 z-50 rounded-full border border-emerald-300 bg-emerald-100 px-4 py-2 text-sm font-semibold text-emerald-950 shadow-lg"
        >
          Handed off · {handoffFlash}
        </div>
      )}
      {panel && (
        <WorkspacePanel
          panelId="voice-settings-panel"
          title="Voice settings"
          invoker={invoker}
          onDismiss={() => setPanel(false)}
        >
          <div className={styles.panel}>
            <section className={styles.card} aria-label="Session">
              <h3>Session</h3>
              <p role="status" className={styles.status}>
                {windingDown && active ? "Wrapping up" : status}
                {active
                  ? ` · ${untimedConversation ? "No conversation time limit" : `${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, "0")}`}${reconnecting ? " · Waiting for connection" : muted ? " · Microphone muted" : " · Listening"}`
                  : ""}
              </p>
              {active && (
                <p className={styles.help} aria-live="off">
                  Elapsed {formatConversationElapsed(elapsedSeconds)} · includes
                  pauses
                </p>
              )}
              {sessionVoiceRun?.effective?.voice && (
                <p className={styles.help}>
                  Session voice:{" "}
                  {sessionVoiceRun.voiceLabel ??
                    sessionVoiceRun.effective.voice}{" "}
                  (
                  {sessionVoiceRun.voiceSource === "script"
                    ? "Agent Script override"
                    : "Voice settings"}
                  )
                </p>
              )}
              {!availability.enabled && availability.reason && (
                <p className={styles.notice}>{availability.reason}</p>
              )}
              {active && (
                <p className={styles.help}>
                  Closing settings keeps the conversation connected.
                </p>
              )}
              <div className="flex flex-wrap gap-2">
                {active && (
                  <Button
                    variant="outline"
                    onClick={() => {
                      connection.current?.mute(!muted);
                      setMuted(!muted);
                    }}
                  >
                    {muted ? "Unmute microphone" : "Mute microphone"}
                  </Button>
                )}
                {active && backendPending && (
                  <>
                    <Button
                      variant="outline"
                      onClick={async () => {
                        const response = await fetch(
                          `/api/canvases/${canvasId}/voice`,
                          {
                            method: "PATCH",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({
                              id: sessionId.current,
                              cancelTask: true,
                            }),
                          },
                        );
                        setTaskNotice(
                          response.ok
                            ? "Task cancellation requested."
                            : "Task cancellation failed; end the session to stop work.",
                        );
                      }}
                    >
                      Cancel voice task
                    </Button>
                  </>
                )}
                {(active || connecting) && (
                  <Button variant="outline" onClick={() => finish()}>
                    End session
                  </Button>
                )}
              </div>
              {active && (backendPending || taskNotice) && (
                <p role="status" className={styles.help}>
                  {backendPending ? "Reading the canvas…" : taskNotice}
                </p>
              )}
            </section>
            <p className={styles.help} role="status">
              {settingsNotice}
            </p>
            {settingsNotice.includes("could not") ||
            settingsNotice.includes("Could not") ? (
              <Button onClick={retrySettings}>Retry saving settings</Button>
            ) : null}
            <fieldset
              disabled={!settingsReady}
              className={styles.card}
              aria-label="Voice and behavior"
            >
              <h3>Voice and behavior</h3>
              <p className={styles.help}>
                Greeting, Conversation Instructions and Goodbye are saved
                separately for this canvas.
              </p>
              <p className={styles.help}>
                Changes save automatically and apply to your next session
                {active ? " or when you restart below" : ""}.
              </p>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={draft.connectionTone}
                  onChange={(event) =>
                    setDraft({ ...draft, connectionTone: event.target.checked })
                  }
                />
                Play a gentle tone while connecting
              </label>
              <p className={styles.help}>
                Off by default. Saved for your account. Stops when voice is
                ready or the connection ends.
              </p>
              <CustomVoiceControls
                key={userId}
                value={draft.voice}
                defaultVoice={defaultVoice}
                disabled={!settingsReady}
                onChange={(voice) => setDraft({ ...draft, voice })}
              />
              <label className="block">
                Greeting
                <textarea
                  aria-label="Greeting"
                  className={styles.shortInstructions}
                  rows={3}
                  maxLength={1000}
                  placeholder="How should the AI greet you?"
                  value={draft.greeting}
                  onChange={(e) =>
                    setDraft({ ...draft, greeting: e.target.value })
                  }
                />
              </label>
              <label className="block">
                Conversation instructions
                <textarea
                  aria-label="Conversation instructions"
                  className="mt-1 min-h-32 w-full rounded border p-2"
                  maxLength={4000}
                  value={draft.instructions}
                  onChange={(e) =>
                    setDraft({ ...draft, instructions: e.target.value })
                  }
                />
              </label>
              <label className="block">
                Goodbye
                <textarea
                  aria-label="Goodbye"
                  className={styles.shortInstructions}
                  rows={3}
                  maxLength={1000}
                  placeholder="For example: End the session when our conversation has finished, after a warm goodbye."
                  value={draft.goodbye}
                  onChange={(e) =>
                    setDraft({ ...draft, goodbye: e.target.value })
                  }
                />
              </label>
              {availability.renewable && (
                <label className="block">
                  Conversation timeout (minutes)
                  <input
                    aria-label="Conversation timeout (minutes)"
                    aria-describedby="conversation-timeout-help"
                    className="mt-1 w-full rounded border p-2"
                    type="number"
                    min={1}
                    step={1}
                    placeholder="No conversation time limit"
                    value={draft.conversationTimeoutMinutes ?? ""}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        conversationTimeoutMinutes:
                          e.target.value === "" ? null : Number(e.target.value),
                      })
                    }
                  />
                  <span id="conversation-timeout-help" className={styles.help}>
                    Leave blank for no conversation time limit. A number starts
                    a gentle wind-down after that many minutes. Changes apply to
                    your next conversation.
                  </span>
                </label>
              )}
              <div className={styles.idleFields}>
                <label className="block">
                  Idle timeout (seconds)
                  <input
                    aria-label="Idle timeout (seconds)"
                    type="number"
                    min={30}
                    max={300}
                    value={draft.idleSeconds}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        idleSeconds: Number(e.target.value),
                      })
                    }
                  />
                </label>
                <label className="block">
                  Idle warning (seconds)
                  <input
                    aria-label="Idle warning (seconds)"
                    type="number"
                    min={5}
                    max={30}
                    value={draft.idleWarningSeconds}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        idleWarningSeconds: Number(e.target.value),
                      })
                    }
                  />
                </label>
              </div>
              <p className={styles.help}>
                After this much silence, a warning gives you time to resume
                before voice ends.
              </p>
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="outline"
                  onClick={() =>
                    setDraft({
                      ...draft,
                      greeting: DEFAULT_LIVE_SETTINGS.greeting,
                      instructions: DEFAULT_LIVE_SETTINGS.instructions,
                      goodbye: DEFAULT_LIVE_SETTINGS.goodbye,
                    })
                  }
                >
                  Reset prompts to default
                </Button>
                {active && (
                  <Button
                    variant="outline"
                    onClick={() => {
                      const previous = sessionId.current;
                      finish("Restart requested");
                      if (previous) void start(previous);
                    }}
                  >
                    Restart with these settings
                  </Button>
                )}
              </div>
              {active && (
                <p className={styles.help}>
                  Restarting keeps the original conversation and goodbye
                  deadlines.
                </p>
              )}
            </fieldset>
            <section
              className={styles.card}
              aria-label="Conversation transcript"
            >
              <h3>Conversation transcript</h3>
              <p className={styles.help}>
                {captionSessions.length
                  ? "Save a conversation before closing or reloading this tab."
                  : "Your session captions will appear here. Save them to a document when you want to keep them."}
              </p>
              <p className={styles.help}>
                {latestTiming?.retention === "memory_only"
                  ? "Timing storage is unavailable. Download the timing before refreshing."
                  : "Timing stays in this tab through refresh for up to 24 hours. A new voice session replaces it. No audio or caption text is stored with timing."}
                {latestTiming?.captureState === "interrupted_by_refresh"
                  ? " This recording stopped at refresh; it does not include later activity."
                  : ""}
              </p>
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="outline"
                  disabled={!latestTiming}
                  onClick={() => {
                    const record = voiceTimingRecord(canvasId, userId);
                    if (record)
                      setTimingPreview(JSON.stringify(record, null, 2));
                  }}
                >
                  View latest timing
                </Button>
                <Button
                  variant="outline"
                  disabled={!latestTiming}
                  onClick={() => {
                    const record = voiceTimingRecord(canvasId, userId);
                    if (!record) return;
                    const url = URL.createObjectURL(
                      new Blob([JSON.stringify(record, null, 2)], {
                        type: "application/json",
                      }),
                    );
                    const link = document.createElement("a");
                    link.href = url;
                    link.download = "voice-timing.json";
                    document.body.append(link);
                    link.click();
                    link.remove();
                    setTimeout(() => URL.revokeObjectURL(url), 1000);
                  }}
                >
                  Download latest timing
                </Button>
                <Button
                  variant="outline"
                  disabled={active || connecting || !latestTiming}
                  onClick={() => {
                    clearVoiceTiming(canvasId, userId);
                    refreshTiming((value) => value + 1);
                    setTimingPreview(null);
                  }}
                >
                  Clear timing
                </Button>
                <Button
                  variant="outline"
                  aria-expanded={captions}
                  onClick={() => setCaptions(!captions)}
                >
                  {captions ? "Hide captions" : "View captions"}
                </Button>
                <Button
                  variant="outline"
                  disabled={
                    !text || documentText === saved || !canSaveTranscript
                  }
                  onClick={() => setPreview(documentText)}
                >
                  Save selected conversation
                </Button>
              </div>
              {timingPreview && (
                <label className="block">
                  Latest timing record — no audio or caption text
                  <textarea
                    aria-label="Latest timing record"
                    readOnly
                    value={timingPreview}
                    className="mt-1 h-48 w-full rounded border p-2 font-mono text-xs"
                  />
                </label>
              )}
              {captionSessions.length > 0 && (
                <label className="block">
                  Conversation
                  <select
                    aria-label="Transcript conversation"
                    className="mt-1 block w-full rounded border p-2"
                    value={selectedSession}
                    onChange={(event) => {
                      const id = event.target.value;
                      selectedSessionRef.current = id;
                      setSelectedSession(id);
                      setTranscript(accumulator.current.snapshot(id));
                    }}
                  >
                    {captionSessions.map((session, index) => (
                      <option key={session.id} value={session.id}>
                        {index === 0 ? "Latest — " : ""}
                        {new Date(session.startedAt).toLocaleString()}
                        {session.id === generation.current && active
                          ? " · In progress"
                          : ""}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {captions && (
                <section
                  aria-label="Temporary voice captions"
                  className="max-h-52 overflow-auto rounded-lg border p-3"
                >
                  <pre className="whitespace-pre-wrap">
                    {text || "No captions yet."}
                  </pre>
                </section>
              )}
            </section>
            <details className={styles.card}>
              <summary>Presets</summary>
              <div className={styles.detailsBody}>
                <label className="block">
                  Preset name
                  <input
                    aria-label="Preset name"
                    maxLength={80}
                    value={presetName}
                    onChange={(e) => setPresetName(e.target.value)}
                  />
                </label>
                <Button
                  disabled={
                    !presetName.trim() ||
                    !liveSettingsSchema.safeParse(draft).success
                  }
                  onClick={() => {
                    const next = [
                      {
                        name: presetName.trim(),
                        version: 2 as const,
                        settings: { ...draft },
                      },
                      ...presets.filter((p) => p.name !== presetName.trim()),
                    ].slice(0, 20);
                    setPresets(next);
                    localStorage.setItem(presetsKey, JSON.stringify(next));
                  }}
                >
                  Save preset
                </Button>
                {presets.map((p) => (
                  <Button
                    key={p.name}
                    variant="outline"
                    onClick={() => setDraft({ ...p.settings })}
                  >
                    Load {p.name}
                  </Button>
                ))}
                <Button
                  variant="outline"
                  onClick={() => exportJson("live-voice-presets.json", presets)}
                >
                  Export presets
                </Button>
              </div>
            </details>
            <details className={styles.card}>
              <summary>Usage and test records</summary>
              <div className={styles.detailsBody}>
                <p className={styles.help}>
                  {availability.enabled
                    ? availability.usagePolicy === "owner_managed"
                      ? `Usage estimate: $${((availability.spentCents ?? 0) / 100).toFixed(2)} today. Spending is managed in OpenAI; no application spending cap.`
                      : `Daily test budget: $${((availability.spentCents ?? 0) / 100).toFixed(2)} charged · $${((availability.reservedCents ?? 0) / 100).toFixed(2)} reserved · $20 limit.`
                    : "Usage is available when voice access is connected."}
                </p>
                {availability.enabled && availability.viewOriginVerified && (
                  <p className={styles.help}>Canvas connection checked.</p>
                )}
                <p className={styles.help}>
                  {availability.renewable
                    ? "No fixed conversation limit unless you set a timeout above. Background connections renew automatically."
                    : "Ten-minute conversations with up to two minutes to wrap up."}{" "}
                  Silence and mute count toward voice usage.
                </p>
                {availability.enabled && availability.decisionsMode && (
                  <p className={styles.help}>
                    {availability.decisionsMode === "native"
                      ? "Native OpenAI Decisions handoff enabled."
                      : "Server-mediated OpenAI Decisions handoff."}
                  </p>
                )}
                <details>
                  <summary>Historical Realtime presets and records</summary>
                  <p>
                    Read-only export; unsupported Realtime controls are not sent
                    to GPT-Live.
                  </p>
                  <Button
                    variant="outline"
                    onClick={() =>
                      exportJson("realtime-voice-history.json", {
                        presets: parseVoicePresets(
                          localStorage.getItem(legacyKeys.presets) ?? "[]",
                        ),
                        records: readVoiceRecords(
                          localStorage,
                          legacyKeys.records,
                        ),
                      })
                    }
                  >
                    Export Realtime history
                  </Button>
                </details>
                <p className={styles.help}>
                  Recorded settings, connection and reconnect times, costs and
                  notes for troubleshooting. No audio or transcript text.
                </p>
                {records.map((r) => (
                  <details key={r.id}>
                    <summary>
                      {r.startedAt} · {r.endedAt ? "Ended" : "Started"}
                      {r.chargedCents !== undefined
                        ? ` · $${(r.chargedCents / 100).toFixed(2)}${r.finalUsage ? "" : " (unconfirmed estimate)"}`
                        : " · Accounting pending"}
                    </summary>
                    <pre className="max-h-64 overflow-auto text-xs whitespace-pre-wrap">
                      {JSON.stringify(r, null, 2)}
                    </pre>
                    <textarea
                      aria-label={`Notes for ${r.id}`}
                      maxLength={4000}
                      value={r.notes}
                      onChange={(e) =>
                        persist(
                          recordsRef.current.map((item) =>
                            item.id === r.id
                              ? { ...item, notes: e.target.value }
                              : item,
                          ),
                        )
                      }
                    />
                    <Button
                      variant="outline"
                      onClick={() => exportJson(`live-voice-${r.id}.json`, r)}
                    >
                      Export record
                    </Button>
                    <Button
                      variant="outline"
                      onClick={() =>
                        persist(
                          recordsRef.current.filter((item) => item.id !== r.id),
                        )
                      }
                    >
                      Delete record
                    </Button>
                  </details>
                ))}
              </div>
            </details>
          </div>
        </WorkspacePanel>
      )}
      {consent && (
        <WorkspacePanel
          panelId="voice-consent-panel"
          title="Start a live test"
          invoker={invoker}
          onDismiss={() => setConsent(false)}
        >
          <div className="space-y-4 text-sm">
            <p>
              Your microphone goes to OpenAI for this conversation. Thinking
              Canvas saves no audio or automatic transcript; provider session
              storage is disabled.
            </p>
            <p>
              Ten minutes, plus up to two minutes to say goodbye. GPT-Live voice
              costs $0.05 per minute, including silence and mute. The shared
              testing limit is $20 daily. Idle voice ends after a warning.
            </p>
            <p>
              Captions remain temporarily in this tab. Save a transcript only
              when you explicitly choose to. Reloading clears unsaved text.
            </p>
            <p>
              Your choice is remembered for this account in this browser, across
              canvases. Voice starts only when you press the voice button.
            </p>
            <Button
              onClick={() => {
                rememberVoiceConsent(userId);
                void start();
              }}
            >
              Allow microphone and start
            </Button>
          </div>
        </WorkspacePanel>
      )}
      {preview !== null && (
        <WorkspacePanel
          panelId="voice-transcript-save"
          title="Save selected conversation"
          invoker={invoker}
          onDismiss={() => setPreview(null)}
        >
          <div className="space-y-4">
            <p>
              This is a snapshot of available captions, not a complete
              recording. {transcript.gaps.join(" ")}
            </p>
            <pre className="max-h-64 overflow-auto text-sm whitespace-pre-wrap">
              {preview}
            </pre>
            <Button
              disabled={!canSaveTranscript || saved === preview}
              onClick={() => {
                try {
                  onSaveTranscript(preview);
                  setSaved(preview);
                  setPreview(null);
                } catch {
                  setError("The transcript document could not be saved.");
                }
              }}
            >
              Save partial transcript as canvas document
            </Button>
          </div>
        </WorkspacePanel>
      )}
      {(error || accessError || (active && taskFailure)) && (
        <div
          role="alert"
          className="absolute top-24 right-4 z-50 w-[min(28rem,calc(100%-2rem))] rounded-lg border border-red-200 bg-white p-3 text-sm text-red-700"
        >
          {error || accessError || taskFailure}
          <Button
            variant="outline"
            onClick={() => {
              setError("");
              setAccessError("");
              setTaskFailure("");
            }}
          >
            Dismiss
          </Button>
        </div>
      )}
      {active && idleWarningAt && (
        <div
          role="alert"
          className="absolute top-24 right-4 z-50 rounded-lg bg-amber-50 p-3 text-sm"
        >
          Voice will end at {new Date(idleWarningAt).toLocaleTimeString()}{" "}
          unless speech resumes.{" "}
          <Button
            variant="outline"
            onClick={async () => {
              const response = await fetch(`/api/canvases/${canvasId}/voice`, {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  id: sessionId.current,
                  keepTalking: true,
                }),
              });
              if (response.ok) setIdleWarningAt(null);
              else setError("Could not extend the idle period.");
            }}
          >
            Keep talking
          </Button>
        </div>
      )}
      {active && (windingDown || remaining <= 60) && (
        <p
          role="status"
          className="absolute top-24 right-4 z-40 rounded-lg bg-amber-50 p-3"
        >
          {untimedConversation
            ? "This voice connection expires"
            : windingDown
              ? "Wrapping up — voice ends"
              : "Wrapping up starts"}{" "}
          in {remaining} seconds.
        </p>
      )}
    </>
  );
}
