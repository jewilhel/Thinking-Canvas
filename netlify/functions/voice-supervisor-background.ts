import { workerInvocationSignature } from "../../src/voice/worker-checkpoint";
import { workerRenewalAfterMs } from "../../src/voice/live-worker-renewal";
import { z } from "zod";
import { sessionInstructionsSchema } from "../../src/voice/session-instructions";
import { nativeCanvasSnapshotSchema } from "../../src/voice/native-decisions-contract";
import {
  previousConversationSchema,
  supervisorSignatureInput,
} from "../../src/voice/previous-conversation";
import { superviseLiveVoice } from "../../src/voice/live-supervisor";
import { createHmac, timingSafeEqual } from "node:crypto";
import OpenAI from "openai";
import { endVoiceCall } from "../../src/voice/end-voice-call";
import { createClient } from "@supabase/supabase-js";
import WebSocket from "ws";
import {
  conservativeUsageCents,
  voiceBudgetAllowsResponse,
} from "../../src/voice/voice-budget";

declare const Netlify: { env: { get(key: string): string | undefined } };
export default async function handler(request: Request) {
  const invocationStartedAt = Date.now();
  const env = (key: string) => Netlify.env.get(key);
  const key = env("OPENAI_API_KEY");
  if (!key || request.method !== "POST")
    return new Response(null, { status: 403 });
  const input = await request.json().catch(() => null);
  if (
    !input ||
    typeof input.id !== "string" ||
    !/^[a-f0-9-]{36}$/.test(input.id)
  )
    return new Response(null, { status: 400 });
  const previous = previousConversationSchema
    .optional()
    .safeParse(input.previousConversation);
  if (!previous.success) return new Response(null, { status: 400 });
  const instructions = sessionInstructionsSchema
    .optional()
    .safeParse(input.instructionState);
  if (!instructions.success) return new Response(null, { status: 400 });
  const native = nativeCanvasSnapshotSchema
    .optional()
    .safeParse(input.nativeSnapshot);
  if (!native.success) return new Response(null, { status: 400 });
  const renewal = z
    .strictObject({ token: z.uuid(), previous: z.uuid() })
    .optional()
    .safeParse(input.renewal);
  if (!renewal.success) return new Response(null, { status: 400 });
  const signature =
    request.headers.get(
      renewal.data ? "x-voice-worker-signature" : "x-voice-signature",
    ) ?? "";
  const expected = renewal.data
    ? workerInvocationSignature(
        key,
        input.id,
        renewal.data.token,
        renewal.data.previous,
      )
    : createHmac("sha256", key)
        .update(
          supervisorSignatureInput(
            input.id,
            previous.data,
            instructions.data,
            native.data,
          ),
        )
        .digest("hex");
  if (
    signature.length !== expected.length ||
    !timingSafeEqual(Buffer.from(signature), Buffer.from(expected))
  )
    return new Response(null, { status: 403 });
  const db = createClient(
    env("NEXT_PUBLIC_SUPABASE_URL")!,
    env("SUPABASE_SERVICE_ROLE_KEY")!,
    { auth: { persistSession: false, autoRefreshToken: false } },
  );
  // The signed endpoint is server-only. Platform retries cannot claim an existing worker.
  const record = await db
    .from("voice_test_sessions")
    .select("worker_protocol")
    .eq("id", input.id)
    .maybeSingle();
  if (record.error || !record.data) return;
  if (renewal.data && record.data.worker_protocol !== 2) return;
  const workerToken = renewal.data?.token ?? crypto.randomUUID();
  const claim =
    record.data.worker_protocol === 2
      ? await db.rpc("claim_live_voice_worker", {
          target_id: input.id,
          target_worker: workerToken,
          target_previous: renewal.data?.previous ?? null,
        })
      : await db
          .from("voice_test_sessions")
          .update({ heartbeat_at: new Date().toISOString() })
          .eq("id", input.id)
          .is("heartbeat_at", null)
          .is("ended_at", null)
          .select()
          .maybeSingle();
  const session = claim.data,
    error = claim.error;
  if (error || !session?.call_id) return;
  if (session.api_kind === "live")
    return superviseLiveVoice(db, key, session, {
      origin: new URL(request.url).origin,
      cookie: request.headers.get("cookie") ?? "",
      previousConversation: previous.data,
      instructionState: instructions.data,
      nativeSnapshot: native.data,
      worker:
        session.worker_protocol === 2
          ? {
              token: workerToken,
              previous: renewal.data?.previous,
              startedAt: invocationStartedAt,
              renewAfterMs: workerRenewalAfterMs(
                env("THINKING_CANVAS_VOICE_WORKER_RENEW_AFTER_SECONDS"),
              ),
            }
          : undefined,
    });
  const expires = Date.parse(session.expires_at);
  let charged = 50; // Conservative allowance for trailing/unreported input and transcription.
  let unknownUsage = false;
  let readinessPublished = false;
  let inflight = false;
  let reason = "connection_ended";
  let closed = false;
  let transportOpen = false;
  const seen = new Set<string>();
  let socket: WebSocket | undefined;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let finish!: () => void;
  const completed = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const stop = (why: string) => {
    if (closed) return;
    closed = true;
    reason = why;
    console.info("Voice supervisor stopped", {
      reason,
      transportOpen,
      readinessPublished,
    });
    finish();
  };
  const deadline = setTimeout(
    () => stop("session_limit"),
    Math.max(0, expires - Date.now()),
  );
  const readyTimeout = setTimeout(() => stop("supervisor_timeout"), 10000);
  const receive = (raw: WebSocket.RawData) => {
    if (closed) return;
    // Inspect events only in volatile memory. Never log or store provider payloads.
    let event;
    try {
      event = JSON.parse(raw.toString());
    } catch {
      unknownUsage = true;
      stop("invalid_event");
      return;
    }
    if (event.type === "session.created" || event.type === "session.updated") {
      const s = event.session;
      if (
        !s ||
        s.model !== "gpt-realtime-2.1" ||
        typeof s.max_output_tokens !== "number" ||
        s.max_output_tokens > 4096 ||
        s.truncation?.token_limits?.post_instructions !== 8192 ||
        s.tools?.length ||
        s.tracing ||
        (s.instructions?.length ?? 0) > 4000
      ) {
        unknownUsage = true;
        stop("unsafe_configuration");
        return;
      }
      clearTimeout(readyTimeout);
      readinessPublished = true;
      void db
        .from("voice_test_sessions")
        .update({ supervisor_ready: true })
        .eq("id", input.id)
        .then((result) => {
          if (result.error) stop("accounting_unavailable");
        });
    }
    if (event.type === "response.created") {
      if (
        inflight ||
        typeof event.response?.max_output_tokens !== "number" ||
        event.response.max_output_tokens > 4096 ||
        event.response?.conversation_id === null ||
        !voiceBudgetAllowsResponse(session.reserved_cents, charged)
      ) {
        unknownUsage = true;
        stop("budget_limit");
        return;
      }
      inflight = true;
    }
    if (
      event.type === "response.done" ||
      event.type === "conversation.item.input_audio_transcription.completed"
    ) {
      const usage =
        event.type === "response.done" ? event.response?.usage : event.usage;
      const id = event.response?.id ?? event.item_id;
      if (typeof id !== "string") {
        unknownUsage = true;
        stop("unknown_usage");
        return;
      }
      const eventKey = `${event.type}:${id}`;
      if (seen.has(eventKey)) return;
      seen.add(eventKey);
      const cents = conservativeUsageCents(usage);
      if (cents === null) {
        unknownUsage = true;
        stop("unknown_usage");
        return;
      }
      charged += cents;
      if (event.type === "response.done") inflight = false;
      if (!voiceBudgetAllowsResponse(session.reserved_cents, charged))
        stop("budget_limit");
    }
    if (event.type === "conversation.item.input_audio_transcription.failed") {
      unknownUsage = true;
      stop("transcription_failed");
    }
  };
  const attach = () => {
    if (closed) return;
    let retrying = false;
    socket = new WebSocket(
      `wss://api.openai.com/v1/realtime?call_id=${encodeURIComponent(session.call_id)}`,
      {
        headers: { Authorization: `Bearer ${key}` },
        handshakeTimeout: 8000,
        family: 4,
        maxPayload: 2_000_000,
      },
    );
    socket.on("open", () => {
      transportOpen = true;
      // Sideband attachment need not replay session.created. Request the current
      // configuration without changing it, then validate session.updated.
      socket?.send(
        JSON.stringify({
          type: "session.update",
          session: { type: "realtime" },
        }),
      );
    });
    socket.on("message", receive);
    socket.on("error", (error) => {
      if (closed) return;
      const status = /^Unexpected server response: (\d{3})$/.exec(
        error.message,
      )?.[1];
      if (
        !readinessPublished &&
        (status === "404" ||
          error.message === "Opening handshake has timed out")
      ) {
        retrying = true;
        retryTimer = setTimeout(attach, 250);
        return;
      }
      console.info("Voice supervisor transport failed", {
        status: status ? Number(status) : undefined,
        timeout: error.message === "Opening handshake has timed out",
      });
      unknownUsage = true;
      stop("supervisor_error");
    });
    socket.on("close", () => {
      if (!retrying) stop("connection_ended");
    });
  };
  let checking = false;
  const heartbeat = setInterval(async () => {
    if (checking || closed) return;
    checking = true;
    try {
      const [access, status] = await Promise.all([
        db.rpc("voice_test_has_access", { target_id: input.id }),
        db
          .from("voice_test_sessions")
          .update({ heartbeat_at: new Date().toISOString() })
          .eq("id", input.id)
          .select("ended_at")
          .single(),
      ]);
      if (access.error || status.error) stop("authorization_unavailable");
      else if (!access.data || status.data?.ended_at) stop("access_changed");
    } catch {
      stop("authorization_unavailable");
    } finally {
      checking = false;
    }
  }, 2000);
  try {
    const started = await db
      .from("voice_test_sessions")
      .update({ worker_started_at: new Date().toISOString() })
      .eq("id", input.id);
    if (started.error) stop("accounting_unavailable");
    else attach();
    await completed;
  } finally {
    clearTimeout(deadline);
    clearTimeout(readyTimeout);
    clearTimeout(retryTimer);
    clearInterval(heartbeat);
    const estimate =
      !readinessPublished || unknownUsage || inflight
        ? session.reserved_cents
        : Math.min(session.reserved_cents, charged);
    // Preserve trusted accounting before provider I/O so an authenticated cleanup
    // retry can settle a dead worker without guessing or losing its usage totals.
    await db
      .from("voice_test_sessions")
      .update({ charged_cents: estimate, end_reason: reason })
      .eq("id", input.id)
      .is("ended_at", null);
    const provider = new OpenAI({ apiKey: key, timeout: 5000, maxRetries: 0 });
    let terminated = false;
    for (let attempt = 0; attempt < 3 && !terminated; attempt++)
      terminated = await endVoiceCall(provider, session.call_id);

    socket?.terminate();
    if (terminated)
      await db.rpc("finish_voice_test", {
        target_id: input.id,
        target_cents: estimate,
        target_reason: reason,
      });
  }
}
