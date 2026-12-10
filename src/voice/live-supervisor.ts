import { LiveGreetingGate } from "./live-greeting";
import { LiveWorkerRenewal, type WorkerIdentity } from "./live-worker-renewal";
import { verifyInstructionView } from "./view-broadcast";
import {
  NativeDecisionController,
  verifyNativeSnapshot,
} from "./native-decisions";
import type { NativeCanvasSnapshot } from "./native-decisions-contract";
import { recordNativeDecisionUsage } from "./native-decisions-usage";
import { WorkerAccessCookies } from "./worker-access";
import type { SessionInstructions } from "./session-instructions";
import { LiveHandoffTiming } from "./live-handoff-timing";
import { broadcastVoiceTaskFailure } from "./broadcast-task-failure";
import type { PreviousConversation } from "./previous-conversation";
import OpenAI from "openai";
import { liveAudioActivity, WorkerOutputGap } from "./live-audio-activity";
import {
  EndingCheckDeferred,
  LiveEndingObserver,
} from "./live-ending-observer";
import { LiveClosingSpeech } from "./live-closing-speech";
import { ConversationEnd } from "./conversation-end";
import { scheduleVoiceGoodbye } from "./voice-goodbye";
import { retryVoiceCheck } from "./retry-voice-check";
import {
  elapsedConversationReply,
  controlRequestIsCurrent,
} from "./live-delegation-contract";
import { LiveDelegationOwner } from "./live-delegation-owner";
import { liveDelegationSignature } from "./live-delegation-signature";
import type { SupabaseClient } from "@supabase/supabase-js";
import WebSocket from "ws";
import { z } from "zod";
import { endVoiceCall } from "./end-voice-call";
import { liveUsageRequiresBudgetStop } from "./usage-policy";
import { LIVE_GREETING_READY_MARKER, liveUsageUnits } from "./live-protocol";
import { parseVoiceExecutionEnvironment } from "./execution-config";

type Session = {
  id: string;
  call_id: string;
  canvas_id: string;
  started_at?: string;
  expires_at: string;
  wrap_up_at?: string | null;
  reserved_cents: number;
  accounting_version?: number;
  worker_protocol?: number;
  provider_expires_at?: string | null;
  conversation_end_at?: string | null;
  conversation_timeout_minutes?: number | null;
  idle_seconds: number;
  idle_warning_seconds: number;
};
/** One trusted owner; provider audio/transcript payloads never leave volatile memory. */
export async function superviseLiveVoice(
  db: SupabaseClient,
  key: string,
  session: Session,
  app: {
    origin: string;
    cookie: string;
    previousConversation?: PreviousConversation;
    instructionState?: SessionInstructions;
    worker?: WorkerIdentity;
    nativeSnapshot?: NativeCanvasSnapshot;
  },
) {
  let renewal:
    LiveWorkerRenewal<ReturnType<typeof captureWorkerState>> | undefined;
  let ownershipLost = false;
  let onNativeContext = (payload: unknown) => {
    void payload;
  };
  const accessCookies = new WorkerAccessCookies(app.cookie);
  let onView = (payload: unknown) => {
    void payload;
  };
  let viewLinkAvailable = true;
  const viewChannel =
    app.instructionState || app.worker
      ? db.channel(`voice-view:${session.id}`, { config: { private: true } })
      : null;
  if (viewChannel) {
    viewChannel.on("broadcast", { event: "native-context" }, ({ payload }) =>
      onNativeContext(payload),
    );
    viewChannel.on("broadcast", { event: "access" }, ({ payload }) => {
      accessCookies.receive(key, session.id, payload);
    });
    viewChannel.on("broadcast", { event: "view" }, ({ payload }) =>
      onView(payload),
    );
    try {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error("View subscription unavailable")),
          6000,
        );
        viewChannel.subscribe((status) => {
          viewLinkAvailable = status === "SUBSCRIBED";
          if (status === "SUBSCRIBED") {
            clearTimeout(timer);
            resolve();
          }
          if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
            clearTimeout(timer);
            reject(new Error("View subscription unavailable"));
          }
        });
      });
    } catch {
      viewLinkAvailable = false;
      if (app.instructionState)
        app.instructionState = { ...app.instructionState, view: null };
      await db.removeChannel(viewChannel).catch(() => {});
    }
  }
  const handoffTiming = new LiveHandoffTiming();
  const workerOutputGap = new WorkerOutputGap();
  const provider = new OpenAI({ apiKey: key, timeout: 5000, maxRetries: 0 });
  const socket = new WebSocket(
    `wss://api.openai.com/v1/live/sessions/${encodeURIComponent(session.call_id)}/attach`,
    {
      headers: { Authorization: `Bearer ${key}` },
      handshakeTimeout: 8000,
      family: 4,
      maxPayload: 2_000_000,
    },
  );
  let reason = "connection_ended",
    stopping = false,
    providerClosed = false,
    ready = false,
    final = false;
  const continuityDiagnostic = (stage: string, greeted: boolean) => {
    console.info("Live conversation continuity", {
      sessionId: session.id,
      stage,
      at: new Date().toISOString(),
      workerStartedAt: app.worker?.startedAt ?? null,
      workerAgeMs:
        app.worker?.startedAt === undefined
          ? null
          : Math.max(0, Date.now() - app.worker.startedAt),
      replacementWorker: !!app.worker?.previous,
      greeted,
    });
  };
  const greetingGate = new LiveGreetingGate((stage, greeted) => {
    continuityDiagnostic(stage, greeted);
    handoffTiming.mark(stage);
  });
  let units = 0,
    lastActivity = Date.now(),
    lastAudio = 0,
    lastInputAudio = 0,
    muted = false,
    checking = false;
  let finish!: () => void;
  const completed = new Promise<void>((resolve) => {
    finish = resolve;
  });
  let drain: ReturnType<typeof setTimeout> | undefined;
  let lastDescription = "",
    lastCancel = "";
  const appendAcks = new Map<
    string,
    { resolve: () => void; reject: () => void }
  >();
  const closingSpeech = new LiveClosingSpeech();
  const sendClosingInstruction = (content: string | undefined) => {
    if (!content || stopping || socket.readyState !== WebSocket.OPEN) return;
    socket.send(
      JSON.stringify({
        type: "session.instructions.append",
        event_id: crypto.randomUUID(),
        delegation_id: null,
        content,
      }),
    );
  };
  const confirmFarewell = () => sendClosingInstruction(closingSpeech.confirm());
  const conversationEnd = new ConversationEnd(() =>
    stop("conversation_finished"),
  );
  const owner: LiveDelegationOwner = new LiveDelegationOwner({
    instructionState: app.instructionState,
    handoffBufferMs: parseVoiceExecutionEnvironment(process.env)
      .THINKING_CANVAS_AI_OPTIMIZED_EXECUTION
      ? 1000
      : undefined,
    endSession: (waitForNewOutput) => {
      console.info("Live ending scheduled", {
        sessionId: session.id,
        waitForNewOutput,
      });
      conversationEnd.request(Date.now(), waitForNewOutput);
    },
    failure: (id, reason) => {
      if (stopping) return;
      void broadcastVoiceTaskFailure(db, session.canvas_id, {
        sessionId: session.id,
        id,
        reason,
      }).catch(() =>
        console.warn("Live failure notification unavailable", {
          sessionId: session.id,
        }),
      );
    },
    previousConversation: app.previousConversation,
    diagnostic: (stage, delegationId) => {
      if (stage === "received")
        handoffTiming.mark("handoff_received", delegationId);
      if (stage === "executing")
        handoffTiming.mark("execution_started", delegationId);
      if (stage === "result_queued")
        handoffTiming.mark("result_queued", delegationId);
      if (
        parseVoiceExecutionEnvironment(process.env)
          .THINKING_CANVAS_AI_OPTIMIZED_EXECUTION &&
        ["received", "result_queued", "clarification_requested"].includes(stage)
      )
        endingObserver?.taskEvidenceChanged();
      console.info("Live handoff stage", {
        sessionId: session.id,
        delegationId,
        stage,
      });
    },
    quiet: () =>
      !endingObserver?.awaitingReview && Date.now() - lastAudio >= 2000,
    append: (type, id, content) => {
      if (renewal?.paused) throw new Error("Worker transfer in progress");
      if (stopping || socket.readyState !== WebSocket.OPEN)
        return Promise.reject(new Error("Live connection unavailable"));
      const eventId = crypto.randomUUID();
      return new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          appendAcks.get(eventId)?.reject();
          stop("result_delivery_timeout");
        }, 10000);
        const settle = (accepted: boolean) => {
          clearTimeout(timer);
          appendAcks.delete(eventId);
          if (accepted) resolve();
          else reject(new Error("Live result delivery unconfirmed"));
        };
        appendAcks.set(eventId, {
          resolve: () => settle(true),
          reject: () => settle(false),
        });
        socket.send(
          JSON.stringify({
            ...closingSpeech.update(type, content),
            delegation_id: id,
            event_id: eventId,
          }),
        );
      });
    },
    cancel: async () => {
      if (renewal?.paused) return;
      lastCancel = new Date().toISOString();
      const cancelled = await db
        .from("voice_test_sessions")
        .update({ backend_cancel_at: lastCancel })
        .eq("id", session.id);
      if (cancelled.error) stop("accounting_unavailable");
    },
    run: async (id, signal, canvasRequest) => {
      if (renewal?.paused) throw new Error("Worker transfer in progress");
      const nativeDecision = nativeController?.takeReceipt(id);
      signal.throwIfAborted();
      const elapsedReply = elapsedConversationReply(
        canvasRequest,
        session.started_at,
      );
      if (elapsedReply !== undefined) return elapsedReply;
      const response = await fetch(
        `${app.origin}/api/canvases/${session.canvas_id}/voice/delegations`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            cookie: accessCookies.cookie,
            ...(app.worker ? { "x-voice-worker": app.worker.token } : {}),
            "x-live-delegation": liveDelegationSignature(
              key,
              session.id,
              id,
              canvasRequest,
              app.worker?.token,
              nativeDecision,
            ),
          },
          body: JSON.stringify({
            sessionId: session.id,
            delegationId: id,
            request: canvasRequest,
            ...(nativeDecision ? { nativeDecision } : {}),
          }),
          signal: AbortSignal.any([signal, AbortSignal.timeout(50000)]),
        },
      );
      if (response.status === 401 || response.status === 403) {
        await handleAuthorizationFailure(response, "canvas");
        throw new Error("Canvas authorization lost");
      }
      const result = await response.json();
      if (!response.ok || !result.completed || typeof result.text !== "string")
        throw new Error("Task failed");
      const targets = z
        .array(z.uuid())
        .max(100)
        .safeParse(result.conversationalTargetIds);
      if (targets.success) nativeController?.updateTargets(targets.data);
      if (
        result.endSession === true &&
        typeof result.clarificationQuestion !== "string"
      )
        return {
          text: result.text,
          endSession: true,
          reportBeforeEnding: result.reportBeforeEnding === true,
        };
      return typeof result.clarificationQuestion === "string"
        ? {
            text: result.text,
            clarificationQuestion: result.clarificationQuestion,
          }
        : {
            text: result.text,
            visibleActionOnly: result.visibleActionOnly === true,
            conversationalTargetIds: result.conversationalTargetIds,
          };
    },
  });
  const endingObserver: LiveEndingObserver = new LiveEndingObserver(
    async (text, signal) => {
      const id = `control:ending-observer:${crypto.randomUUID()}`;
      const request = { kind: "ending_check" as const, text };
      const response = await fetch(
        `${app.origin}/api/canvases/${session.canvas_id}/voice/delegations`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            cookie: accessCookies.cookie,
            ...(app.worker ? { "x-voice-worker": app.worker.token } : {}),
            "x-live-delegation": liveDelegationSignature(
              key,
              session.id,
              id,
              request,
              app.worker?.token,
            ),
          },
          body: JSON.stringify({
            sessionId: session.id,
            delegationId: id,
            request,
          }),
          signal: signal
            ? AbortSignal.any([signal, AbortSignal.timeout(50000)])
            : AbortSignal.timeout(50000),
        },
      );
      if (response.status === 401 || response.status === 403) {
        await handleAuthorizationFailure(response, "ending");
        throw new Error("Canvas authorization lost");
      }
      if (!response.ok) {
        console.warn("Live ending check failed", {
          sessionId: session.id,
          status: response.status,
        });
        if (response.status === 409) throw new EndingCheckDeferred();
        throw new Error("Live ending check unavailable");
      }
      const result = await response.json();
      if (result.completed !== true)
        throw new Error("Live ending decision unconfirmed");
      return {
        end: result.completed === true && result.endSession === true,
        canvasAction: result.completed === true && result.canvasAction === true,
        readyToEnd: result.completed === true && result.readyToEnd === true,
        visibleOnly: result.visibleOnly === true,
      };
    },
    () => {
      if (!stopping && !owner.busy) {
        console.info("Live ending observed", { sessionId: session.id });
        conversationEnd.confirmCompletedExchange();
      }
    },
    (decision) =>
      console.info("Live ending decision", {
        sessionId: session.id,
        ...decision,
        canvasBusy: owner.busy,
      }),
    (observed) => {
      owner.requestObservedCanvasWork(Date.now(), observed);
    },
    confirmFarewell,
    (decision) => {
      if (decision.visibleOnly !== undefined)
        owner.setVisibleInstructionMode(decision.visibleOnly);
      sendClosingInstruction(closingSpeech.resume(decision));
    },
    parseVoiceExecutionEnvironment(process.env)
      .THINKING_CANVAS_AI_OPTIMIZED_EXECUTION ||
      app.instructionState ||
      app.worker
      ? (context: string) =>
          JSON.stringify({
            turns: JSON.parse(context),
            participantSpeech: endingObserver.participantHistory(),
            ...owner.endingDecisionState(),
          })
      : undefined,
    () =>
      sendClosingInstruction(
        "The application verified that the participant's instructed ending condition is now met and no required work remains. Give one brief natural farewell now, then stop speaking so the supervisor can close. Do not ask for another end-session command. If the participant corrects the result, adds work or resumes a topic, defer closing and follow their new instruction.",
      ),
    !!app.instructionState,
  );
  let lastViewAt = Date.now();
  let latestViewRevision = app.instructionState?.view?.revision ?? -1;
  const notifyView = () => {
    if (stopping || renewal?.paused || socket.readyState !== WebSocket.OPEN)
      return;
    const view = owner.endingDecisionState().sessionInstructions?.view;
    socket.send(
      JSON.stringify({
        type: "session.instructions.append",
        event_id: crypto.randomUUID(),
        delegation_id: null,
        content: view
          ? `Canvas view revision ${view.revision}, scene ${view.frame.sceneId ?? "none"}, fully visible note candidates ${view.fullyVisibleNoteIds.length}. If the participant explicitly requested visible-only note guidance, stop using previous-view note guidance and any source text in the startup snapshot. Delegate a current-view reread to Canvas AI now before asking a script question, adopting a persona or continuing steps. Resolve duplicate note titles only among the latest eligible IDs supplied to Canvas AI. Otherwise keep this as silent context; normal canvas access is unchanged.`
          : "Canvas view sync is unavailable. If visible-only note instructions were requested, pause note-directed steps and ending conditions until the view reconnects; never substitute offscreen notes. Normal canvas access otherwise continues.",
      }),
    );
  };
  onView = (payload) => {
    if (renewal?.paused && renewal.intercept({ type: "worker.view", payload }))
      return;
    const view = verifyInstructionView(key, session.id, payload);
    if (!view || view.revision < latestViewRevision) return;
    lastViewAt = Date.now();
    latestViewRevision = view.revision;
    const previous = owner.endingDecisionState().sessionInstructions?.view;
    const changed =
      JSON.stringify(previous?.frame) !== JSON.stringify(view.frame);
    if (owner.updateInstructionView(view)) {
      endingObserver.taskEvidenceChanged();
      if (changed) {
        if (owner.visibleInstructionMode) {
          conversationEnd.cancel();
          sendClosingInstruction(
            closingSpeech.resume({ end: false, canvasAction: false }),
          );
        }
        notifyView();
      }
    }
  };
  const nativeController = new NativeDecisionController({
    send: (event) => socket.send(JSON.stringify(event)),
    deliver: (event, completedNative) => handleEvent(event, completedNative),
    ready: () => sendStartupProbe(),
    meter: async (id, status, decision) => {
      if (!app.worker)
        throw new Error("Native decisions require worker ownership");
      await recordNativeDecisionUsage(
        db,
        session.id,
        app.worker.token,
        id,
        status,
        decision,
      );
    },
    failure: (reason) => stop(reason),
    diagnostic: (stage, id) => {
      if (
        stage === "native_decision_requested" ||
        stage === "native_decision_completed"
      )
        handoffTiming.mark(stage, id);
      // Native work supersedes read-only observer judgments made before handoff.
      if (stage === "native_decision_requested")
        endingObserver.taskEvidenceChanged();
      console.info("Native voice decision", { sessionId: session.id, stage });
    },
  });
  onNativeContext = (payload) => {
    if (
      renewal?.paused &&
      renewal.intercept({ type: "worker.native_context", payload })
    )
      return;
    const snapshot = verifyNativeSnapshot(key, session.id, payload);
    if (snapshot) nativeController?.updateView(snapshot);
  };
  const taskTimer = setInterval(() => {
    if (renewal?.paused) return;
    nativeController?.tick();
    if (
      app.instructionState?.view &&
      (!viewLinkAvailable || Date.now() - lastViewAt > 15000) &&
      owner.endingDecisionState().sessionInstructions?.view
    ) {
      owner.updateInstructionView(null);
      endingObserver.taskEvidenceChanged();
      if (owner.visibleInstructionMode) {
        conversationEnd.cancel();
        sendClosingInstruction(
          closingSpeech.resume({ end: false, canvasAction: false }),
        );
      }
      notifyView();
    }

    owner.tick(Date.now(), nativeController.awaitingDecision);
    endingObserver?.tick(
      owner.busy ||
        nativeController.awaitingDecision ||
        (conversationEnd.armed && !conversationEnd.awaitingOutput),
      Date.now() - lastAudio >= 1500,
      Date.now(),
      Date.now() - lastInputAudio >= 1500,
      owner.executing || nativeController.awaitingDecision,
    );
    conversationEnd.tick(
      owner.busy || nativeController.awaitingDecision,
      Date.now() - lastAudio >= 2500,
    );
  }, 250);
  const probeId = crypto.randomUUID();
  const stop = (why: string) => {
    if (stopping) return;
    stopping = true;
    console.info("Live supervisor stopped", {
      sessionId: session.id,
      reason: why,
    });
    handoffTiming.mark("capture_ended");
    const timing = handoffTiming.export();
    const { events: timingEvents, ...timingMetadata } = timing;
    console.info(
      "Live handoff timing metadata",
      JSON.stringify({ sessionId: session.id, ...timingMetadata }),
    );
    for (const event of timingEvents)
      console.info(
        "Live handoff timing event",
        JSON.stringify({ sessionId: session.id, ...event }),
      );
    endingObserver?.close();
    for (const ack of appendAcks.values()) ack.reject();
    reason = why;
    clearInterval(taskTimer);
    void owner.cancel();
    // Fence a close against ownership transfer before issuing any provider command.
    const drainProvider = () => {
      if (socket.readyState === WebSocket.OPEN)
        socket.send(JSON.stringify({ type: "session.close" }));
      drain = setTimeout(finish, 8000);
      if (providerClosed) finish();
    };
    if (app.worker) {
      void db
        .from("voice_test_sessions")
        .update({ close_requested_at: new Date().toISOString() })
        .eq("id", session.id)
        .eq("worker_token", app.worker.token)
        .select("id")
        .maybeSingle()
        .then((result) => {
          if (result.error || !result.data) {
            ownershipLost = true;
            finish();
          } else drainProvider();
        });
    } else drainProvider();
  };
  let authorizationFailure = false;
  const handleAuthorizationFailure = async (
    response: Response,
    phase: "canvas" | "ending",
  ) => {
    console.warn("Live backend access rejected", {
      sessionId: session.id,
      phase,
      status: response.status,
      applicationJson:
        response.headers.get("content-type")?.includes("application/json") ??
        false,
    });
    if (authorizationFailure || stopping) return;
    authorizationFailure = true;
    await broadcastVoiceTaskFailure(db, session.canvas_id, {
      sessionId: session.id,
      id: `access:${crypto.randomUUID()}`,
      reason: "access_lost",
    }).catch(() => {});
    stop("backend_access_lost");
  };
  const sendStartupProbe = () => {
    continuityDiagnostic(
      "startup_probe_sent",
      greetingGate.exportWorkerState(),
    );
    handoffTiming.mark("startup_probe_sent");
    socket.send(
      JSON.stringify({
        type: "session.thinking.append",
        event_id: probeId,
        delegation_id: null,
        content:
          "The application supervisor is connected. Canvas AI is available through client delegation for canvas questions, requested object and document creation and editing, selection, opening and closing documents, comments, and undo. Use the participant’s natural wording.",
      }),
    );
  };
  socket.on("open", () => {
    if (app.worker?.previous) {
      renewal?.providerConnected();
      return;
    }
    if (app.nativeSnapshot) nativeController!.start(app.nativeSnapshot);
    else sendStartupProbe();
  });
  const handleEvent = (
    event: ReturnType<typeof JSON.parse>,
    completedNative = false,
  ) => {
    if (event.type === "worker.native_context") {
      onNativeContext(event.payload);
      return;
    }
    if (event.type === "worker.view") {
      onView(event.payload);
      return;
    }
    if (event.type === "worker.audio_activity") {
      const at = Number(event.at);
      if (event.direction === "input" && muted) return;
      lastActivity = Math.max(lastActivity, at);
      lastAudio = Math.max(lastAudio, at);
      workerOutputGap.observe(event.direction, at);
      if (event.direction === "input")
        lastInputAudio = Math.max(lastInputAudio, at);
      else conversationEnd.output(at);
      return;
    }
    if (
      app.worker &&
      event.type === "session.started" &&
      Number.isFinite(event.session?.expires_at)
    ) {
      const expires = new Date(event.session.expires_at * 1000).toISOString();
      session.provider_expires_at = session.expires_at = expires;
      installGoodbye();
      if (!app.worker.previous)
        void db
          .from("voice_test_sessions")
          .update({ expires_at: expires, provider_expires_at: expires })
          .eq("id", session.id)
          .eq("worker_token", app.worker.token)
          .then((result) => {
            if (result.error) stop("accounting_unavailable");
          });
    }
    if (
      event.type === "session.thinking.appended" &&
      event.client_event_id === probeId &&
      !stopping
    ) {
      ready = true;
      if (!viewLinkAvailable) notifyView();
      void db
        .from("voice_test_sessions")
        .update({ supervisor_ready: true })
        .eq("id", session.id)
        .then((result) => {
          if (result.error) stop("accounting_unavailable");
        });
    }
    if (
      [
        "session.delegation.created",
        "session.instructions.appended",
        "session.commentary.appended",
      ].includes(event.type)
    )
      console.info("Live control event", {
        sessionId: session.id,
        type: event.type,
        clientEventId: event.client_event_id ?? null,
      });
    if (
      event.type.endsWith(".appended") &&
      typeof event.client_event_id === "string"
    )
      appendAcks.get(event.client_event_id)?.resolve();
    if (
      event.type === "session.input_transcript.delta" &&
      typeof event.delta === "string" &&
      event.delta.trim()
    ) {
      conversationEnd.cancel();
    }
    if (event.type === "session.delegation.created") conversationEnd.pause();
    if (
      event.type === "session.output_transcript.delta" &&
      typeof event.delta === "string" &&
      event.delta.trim().length > 0
    )
      conversationEnd.output();
    if (!stopping) {
      if (event.type === "session.input_transcript.delta")
        handoffTiming.mark("input_caption_arrival");
      if (event.type === "session.output_transcript.delta")
        handoffTiming.mark("output_caption_arrival");
      owner.receive(event, Date.now(), completedNative);
      endingObserver?.receive(event);
    }
    if (event.type === "session.input_audio.muted") muted = true;
    if (event.type === "session.input_audio.unmuted") {
      muted = false;
      lastActivity = Date.now();
      if (greetingGate.claim(event, ready, stopping)) {
        socket.send(
          JSON.stringify({
            type: "session.commentary.append",
            event_id: crypto.randomUUID(),
            delegation_id: null,
            content: `${LIVE_GREETING_READY_MARKER} The participant's audio connection is now ready. Never invent their name: use only their confirmed preferred name from session instructions, or greet neutrally. Follow any startup or greeting preferences in their conversation instructions, including preferred wording, tone, or a request for no greeting. Those preferences take precedence over the fallback below. If they did not specify a greeting preference, offer one short, warm, naturally varied greeting and then let them lead; avoid a repetitive generic offer to help. If they are already speaking, let them finish and respond to their request instead of interrupting with a greeting. Do not claim to remember a previous conversation unless that context is actually available. Perform any participant-instructed startup reads or actions before the dependent greeting or step. Use the session reference snapshot for specifically requested reads when complete and unambiguous; delegate edits or further inspection, and wait for verified results. Otherwise do not inspect or change the canvas just for a greeting. This is the single opening greeting opportunity, not an instruction to greet again on a later update.`,
          }),
        );
        continuityDiagnostic(
          "greeting_trigger_sent",
          greetingGate.exportWorkerState(),
        );
        handoffTiming.mark("greeting_trigger_sent");
      }
    }
    if (
      event.type === "session.input_audio.append" ||
      event.type === "session.output_audio.delta"
    ) {
      if (stopping || (muted && event.type === "session.input_audio.append"))
        return;
      const nonSilent = liveAudioActivity(event);
      handoffTiming.audio(
        event.type === "session.input_audio.append" ? "input" : "output",
        nonSilent,
      );
      if (nonSilent) {
        lastActivity = lastAudio = Date.now();
        workerOutputGap.observe(
          event.type === "session.input_audio.append" ? "input" : "output",
          lastAudio,
        );
        if (event.type === "session.input_audio.append")
          lastInputAudio = lastAudio;
        if (event.type === "session.output_audio.delta")
          conversationEnd.output();
      }
      return;
    }
    if (
      event.type === "session.usage.updated" ||
      event.type === "session.closed"
    ) {
      const next = liveUsageUnits(event.usage?.seconds);
      if (next !== null) {
        units = Math.max(units, next);
        if (event.type === "session.closed") final = true;
      } else if (event.type !== "session.closed") stop("unknown_usage");
      if (liveUsageRequiresBudgetStop(session, units)) stop("budget_limit");
    }
    if (event.type === "session.closed") {
      providerClosed = true;
      stop("provider_closed");
      finish();
    }
    if (event.type === "error") {
      const code = event.error?.code;
      console.warn("Live provider error", {
        sessionId: session.id,
        code: typeof code === "string" ? code.slice(0, 100) : null,
      });
      stop("provider_error");
    }
  };
  socket.on("message", (raw) => {
    let event;
    try {
      event = JSON.parse(raw.toString());
    } catch {
      stop("invalid_event");
      return;
    }
    if (!event || typeof event.type !== "string") {
      stop("invalid_event");
      return;
    }
    if (renewal?.intercept(event)) return;
    if (nativeController?.receive(event)) return;
    handleEvent(event);
  });
  socket.on("error", () => stop("supervisor_error"));
  socket.on("close", () => {
    stop("connection_lost");
    finish();
  });
  let clearGoodbye = () => {};
  const installGoodbye = () => {
    clearGoodbye();
    clearGoodbye = scheduleVoiceGoodbye({
      expiresAt: Math.min(
        Date.parse(session.expires_at),
        session.conversation_end_at
          ? Date.parse(session.conversation_end_at)
          : Infinity,
      ),
      conversationMinutes: session.conversation_timeout_minutes ?? undefined,
      wrapUpAt: session.wrap_up_at ? Date.parse(session.wrap_up_at) : undefined,
      say: (content) => {
        if (
          !stopping &&
          !renewal?.paused &&
          ready &&
          socket.readyState === WebSocket.OPEN
        )
          socket.send(
            JSON.stringify({
              ...closingSpeech.update("session.commentary.append", content),
              event_id: crypto.randomUUID(),
              delegation_id: null,
            }),
          );
      },
      end: () => stop("session_limit"),
    });
  };
  if (!app.worker) installGoodbye();
  const readyTimeout = setTimeout(() => {
    if (!ready && !app.worker?.previous) stop("supervisor_timeout");
  }, 10000);
  const heartbeat = setInterval(async () => {
    if (checking || stopping || renewal?.paused) return;
    checking = true;
    try {
      const [access, state] = await retryVoiceCheck(
        () =>
          Promise.all([
            db.rpc("voice_test_has_access", { target_id: session.id }),
            db
              .from("voice_test_sessions")
              .update({
                heartbeat_at: new Date().toISOString(),
              })
              .eq("id", session.id)
              .eq(
                app.worker ? "worker_token" : "id",
                app.worker?.token ?? session.id,
              )
              .select(
                "close_requested_at,ended_at,idle_keepalive_at,backend_cancel_at,describe_requested_at,backend_reserved_units,selected_object_ids",
              )
              .single(),
          ]),
        ([access, state]) => Boolean(access.error || state.error),
      );
      if (stopping) return;
      if (access.error || state.error) {
        console.warn("Live access check failed", {
          sessionId: session.id,
          accessCode: access.error?.code,
          stateCode: state.error?.code,
        });
        stop("authorization_unavailable");
        return;
      } else if (state.data.close_requested_at || state.data.ended_at)
        stop("user_left");
      else if (!access.data) stop("access_changed");
      if (stopping) return;
      nativeController?.updateSelection(state.data.selected_object_ids ?? []);
      if (state.data?.idle_keepalive_at)
        lastActivity = Math.max(
          lastActivity,
          Math.min(Date.now(), Date.parse(state.data.idle_keepalive_at)),
        );
      if (
        state.data?.backend_cancel_at &&
        state.data.backend_cancel_at !== lastCancel
      ) {
        lastCancel = state.data.backend_cancel_at;
        // Ignore the cancellation timestamp written by the owner unless there is pending work.
        if (owner.busy) await owner.cancel(false);
      }
      if (
        state.data?.describe_requested_at &&
        state.data.describe_requested_at !== lastDescription
      ) {
        lastDescription = state.data.describe_requested_at;
        if (
          controlRequestIsCurrent(lastDescription, state.data.backend_cancel_at)
        )
          owner.requestDescription(`control:${lastDescription}`);
        lastActivity = Date.now();
      }
      if (owner.busy || state.data?.backend_reserved_units > 0)
        lastActivity = Date.now();
      const idleDeadline =
        lastActivity +
        (session.idle_seconds + session.idle_warning_seconds) * 1000;
      const windingDown = Boolean(
        session.wrap_up_at && Date.now() >= Date.parse(session.wrap_up_at),
      );
      const warning =
        !windingDown && Date.now() >= lastActivity + session.idle_seconds * 1000
          ? new Date(idleDeadline).toISOString()
          : null;
      const checkpoint = await db
        .from("voice_test_sessions")
        .update({ idle_warning_at: warning })
        .eq("id", session.id);
      if (checkpoint.error) stop("accounting_unavailable");
      if (units)
        await db.rpc("checkpoint_live_voice_usage", {
          target_id: session.id,
          target_units: units,
        });
      if (
        !windingDown &&
        Date.now() - lastActivity >
          (session.idle_seconds + session.idle_warning_seconds) * 1000
      )
        stop("idle_limit");
    } catch (error) {
      console.warn("Live supervisor check threw", {
        sessionId: session.id,
        errorName: error instanceof Error ? error.name : "UnknownError",
        frames:
          error instanceof Error ? error.stack?.split("\n").slice(1, 4) : [],
      });
      stop("supervisor_check_failed");
    } finally {
      checking = false;
    }
  }, 2000);
  function captureWorkerState() {
    if (
      !owner.canCheckpoint ||
      !endingObserver.canCheckpoint ||
      nativeController?.busy ||
      appendAcks.size
    )
      throw new Error("Supervisor work is not settled");
    return {
      v: 1 as const,
      native: nativeController?.exportWorkerState(),
      accessCookies: accessCookies.exportWorkerState(),
      timing: handoffTiming.exportWorkerState(),
      owner: owner.exportWorkerState(),
      ending: endingObserver.exportWorkerState(),
      closing: closingSpeech.exportWorkerState(),
      conversationEnd: conversationEnd.exportWorkerState(),
      units,
      lastActivity,
      lastAudio,
      lastInputAudio,
      lastWorkerOutput: workerOutputGap.exportWorkerState(),
      muted,
      final,
      greeted: greetingGate.exportWorkerState(),
      lastDescription,
      lastCancel,
      lastViewAt,
      latestViewRevision,
    };
  }
  function restoreWorkerState(state: ReturnType<typeof captureWorkerState>) {
    if (state.v !== 1) throw new Error("Unsupported worker state");
    if (state.native) nativeController?.restoreWorkerState(state.native);
    if (state.accessCookies)
      accessCookies.restoreWorkerState(state.accessCookies);
    handoffTiming.restoreWorkerState(state.timing);
    owner.restoreWorkerState(state.owner);
    endingObserver.restoreWorkerState(state.ending);
    closingSpeech.restoreWorkerState(state.closing);
    conversationEnd.restoreWorkerState(state.conversationEnd);
    // Previous preview workers used one timestamp for both directions.
    workerOutputGap.restoreWorkerState(
      state.lastWorkerOutput ?? state.lastAudio,
    );
    ({
      units,
      lastActivity,
      lastAudio,
      lastInputAudio,
      muted,
      final,
      lastDescription,
      lastCancel,
      lastViewAt,
      latestViewRevision,
    } = state);
    greetingGate.restoreWorkerState(state.greeted);
    app.instructionState = state.owner.instructionState;
    app.previousConversation = state.owner.previousConversation;
    ready = true;
    installGoodbye();
  }
  if (app.worker) {
    renewal = new LiveWorkerRenewal({
      db,
      key,
      sessionId: session.id,
      identity: app.worker,
      origin: app.origin,
      cookie: () => accessCookies.cookie,
      canCheckpoint: () =>
        ready &&
        !stopping &&
        !nativeController?.busy &&
        !owner.busy &&
        owner.canCheckpoint &&
        endingObserver.canCheckpoint &&
        !appendAcks.size &&
        !conversationEnd.armed,
      outputQuiet: () => workerOutputGap.quiet(),
      capture: captureWorkerState,
      restore: restoreWorkerState,
      send: (event) => {
        if (socket.readyState !== WebSocket.OPEN)
          throw new Error("Worker socket unavailable");
        socket.send(JSON.stringify(event));
      },
      receive: handleEvent,
      retire: () => {
        ownershipLost = true;
        stopping = true;
        finish();
      },
      fail: (reason) => stop(reason),
      diagnostic: (stage) => {
        const at = new Date().toISOString();
        console.info("Live worker lifecycle", {
          sessionId: session.id,
          stage,
          at,
          workerStartedAt: app.worker?.startedAt ?? null,
          greeted: greetingGate.exportWorkerState(),
        });
        if (stage === "boundary_sent")
          handoffTiming.mark("worker_boundary_sent");
        if (stage === "activated") handoffTiming.mark("worker_activated");
      },
    });
  }
  try {
    if (renewal) await renewal.start();
    const started = app.worker?.previous
      ? { error: null }
      : await db
          .from("voice_test_sessions")
          .update({ worker_started_at: new Date().toISOString() })
          .eq("id", session.id);
    if (started.error) stop("accounting_unavailable");
    await completed;
  } finally {
    stopping = true;
    endingObserver.close();
    clearGoodbye();
    clearTimeout(readyTimeout);
    clearTimeout(drain);
    clearInterval(heartbeat);
    clearInterval(taskTimer);
    await renewal?.close();
    if (viewChannel) await db.removeChannel(viewChannel).catch(() => {});
    const ownership = app.worker
      ? await db
          .from("voice_test_sessions")
          .select("worker_token")
          .eq("id", session.id)
          .maybeSingle()
      : null;
    const owns =
      !app.worker ||
      (!ownershipLost &&
        !ownership?.error &&
        ownership?.data?.worker_token === app.worker.token);
    await nativeController?.close(owns);
    await owner.close(owns);
    if (!owns) {
      socket.terminate();
      return;
    }
    if (units)
      await db.rpc("checkpoint_live_voice_usage", {
        target_id: session.id,
        target_units: units,
        target_final: final,
      });
    let terminated = providerClosed;
    for (let attempt = 0; attempt < 3 && !terminated; attempt++)
      terminated = await endVoiceCall(provider, session.call_id, "live");
    socket.terminate();
    if (terminated) {
      await db
        .from("voice_test_sessions")
        .update({
          provider_closed_at: new Date().toISOString(),
          end_reason: final ? reason : `${reason}_usage_unconfirmed`,
        })
        .eq("id", session.id);
      await db.rpc("finish_live_voice_test", {
        target_id: session.id,
        target_reason: final ? reason : `${reason}_usage_unconfirmed`,
      });
    }
  }
}
