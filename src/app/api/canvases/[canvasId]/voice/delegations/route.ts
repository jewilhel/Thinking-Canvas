import { conversationElapsedSeconds } from "@/voice/session-elapsed";
import OpenAI from "openai";
import { ExecutionTrace } from "@/ai/execution-trace";
import { parseVoiceExecutionEnvironment } from "@/voice/execution-config";
import { createDecisionsAdapter } from "@/ai/decisions-adapter";
import { parseDecisionsEnvironment } from "@/ai/decisions-config";
import { DecisionsPrimaryGateway } from "@/ai/decisions-primary-gateway";
import { NativeDecisionsGateway } from "@/ai/native-decisions-gateway";
import { nativeDecisionReceiptSchema } from "@/voice/native-decisions-contract";
import { nativeDecisionsEnabled } from "@/voice/native-decisions";
import { decideTurn } from "@/voice/decisions-turn";
import { voiceEndingRequest } from "@/voice/live-ending-observer";
import { delegationDiagnostic } from "@/voice/delegation-diagnostic";
import { timingSafeEqual } from "node:crypto";
import { z } from "zod";
import {
  authorizeVoice,
  voiceProvider,
  voiceService,
} from "@/voice/voice-server";
import { liveDelegationSignature } from "@/voice/live-delegation-signature";
import {
  defaultLiveCanvasRequest,
  liveCanvasRequestSchema,
  voiceBackendUnits,
  voiceBackendReservationUnits,
  VOICE_REQUEST_MAX_BYTES,
  VOICE_CANVAS_TIMEOUT_MS,
  VOICE_RESPONSE_MAX_TOKENS,
  VOICE_CONVERSATION_MARKER,
} from "@/voice/live-delegation-contract";
import { createClient } from "@/lib/supabase/server";
import {
  completeAiRun,
  cancelAiRun,
  failAiRun,
} from "@/ai/collaborator-run-service";
import { OpenAiPrimaryAiGateway } from "@/ai/openai-primary-ai-gateway";
import { parsePrimaryAiProviderEnvironment } from "@/ai/primary-ai-gateway-factory";
export const maxDuration = 60;
export async function POST(
  request: Request,
  context: { params: Promise<{ canvasId: string }> },
) {
  const trace = new ExecutionTrace();
  const { canvasId } = await context.params;
  const body = z
    .strictObject({
      sessionId: z.uuid(),
      delegationId: z.string().min(1).max(512),
      request: liveCanvasRequestSchema.default(defaultLiveCanvasRequest),
      nativeDecision: nativeDecisionReceiptSchema.optional(),
    })
    .safeParse(await request.json().catch(() => null));
  const user = await authorizeVoice(canvasId);
  if (!body.success || !user) return new Response(null, { status: 403 });
  const workerToken = z
    .uuid()
    .optional()
    .safeParse(request.headers.get("x-voice-worker") ?? undefined);
  if (!workerToken.success) return new Response(null, { status: 403 });
  const signature = request.headers.get("x-live-delegation") ?? "";
  const expected = liveDelegationSignature(
    process.env.OPENAI_API_KEY!,
    body.data.sessionId,
    body.data.delegationId,
    body.data.request,
    workerToken.data,
    body.data.nativeDecision,
  );
  if (
    !/^[a-f0-9]{64}$/.test(signature) ||
    !timingSafeEqual(Buffer.from(signature), Buffer.from(expected))
  )
    return new Response(null, { status: 403 });
  const db = voiceService();
  const session = await db
    .from("voice_test_sessions")
    .select("id,selected_object_ids,worker_protocol,started_at")
    .eq("id", body.data.sessionId)
    .eq("canvas_id", canvasId)
    .eq("user_id", user.id)
    .single();
  if (session.error) return new Response(null, { status: 403 });
  const config = parsePrimaryAiProviderEnvironment(process.env);
  const executionConfig = parseVoiceExecutionEnvironment(process.env);
  const decisionsConfig = parseDecisionsEnvironment(process.env);
  if (
    body.data.nativeDecision &&
    (!nativeDecisionsEnabled(process.env) || !workerToken.data)
  )
    return new Response(null, { status: 403 });
  if (config.THINKING_CANVAS_AI_GATEWAY !== "openai")
    return new Response(null, { status: 503 });
  const lane =
    body.data.request.kind === "ending_check" &&
    executionConfig.THINKING_CANVAS_VOICE_CLASSIFICATION_LANE
      ? "classification"
      : "mutation";
  if (session.data.worker_protocol === 2 && !workerToken.data)
    return new Response(null, { status: 403 });
  const claim =
    session.data.worker_protocol === 2
      ? await db.rpc("reserve_owned_voice_task", {
          target_session: body.data.sessionId,
          target_delegation: body.data.delegationId,
          target_worker: workerToken.data!,
          target_lane: lane,
        })
      : await db.rpc(
          lane === "classification"
            ? "reserve_voice_classification"
            : "reserve_voice_delegation",
          {
            target_session: body.data.sessionId,
            target_delegation: body.data.delegationId,
          },
        );
  if (claim.error)
    return Response.json(
      { error: "The voice task could not reserve shared allowance." },
      { status: 409 },
    );
  if (!claim.data?.id)
    return Response.json({ duplicate: true }, { status: 202 });
  const taskId: string = claim.data.id;
  trace.mark("admission");
  const controller = new AbortController();
  const signal = AbortSignal.any([
    request.signal,
    controller.signal,
    AbortSignal.timeout(45000),
  ]);
  let units: number | null = 0,
    runId: string | undefined,
    taskStatus = "failed",
    requestBytes: number | undefined;
  let stage = "authorization";
  let drainShadow: (() => Promise<void>) | undefined;
  const stillAllowed = async () => {
    signal.throwIfAborted();
    const [access, current] = await Promise.all([
      db.rpc("voice_test_has_access", { target_id: body.data.sessionId }),
      db
        .from("voice_test_sessions")
        .select("close_requested_at,provider_closed_at,backend_cancel_at")
        .eq("id", body.data.sessionId)
        .single(),
    ]);
    if (
      access.error ||
      !access.data ||
      current.error ||
      current.data.close_requested_at ||
      current.data.provider_closed_at ||
      (current.data.backend_cancel_at &&
        Date.parse(current.data.backend_cancel_at) >=
          Date.parse(claim.data.created_at))
    ) {
      controller.abort();
      throw new DOMException("Voice task cancelled", "AbortError");
    }
  };
  let checking = false;
  let decisionChargedUnits = 0;
  let decisionUnknownUsage = false;
  const decisionsAdapter = decisionsConfig.OPENAI_API_KEY
    ? createDecisionsAdapter(decisionsConfig.OPENAI_API_KEY, {
        reserve: async (maximumUnits) => {
          await stillAllowed();
          if (maximumUnits > 12000)
            throw new Error("Decision reservation exceeds task headroom");
          return String(maximumUnits);
        },
        settle: async (reservationId, actualUnits) => {
          decisionChargedUnits += actualUnits ?? Number(reservationId);
          decisionUnknownUsage ||= actualUnits === null;
          units = decisionUnknownUsage ? null : decisionChargedUnits;
        },
      })
    : null;
  const watchdog = setInterval(async () => {
    if (checking) return;
    checking = true;
    try {
      await stillAllowed();
    } catch {
      controller.abort();
    } finally {
      checking = false;
    }
  }, 750);
  try {
    await stillAllowed();
    if (body.data.request.kind === "ending_check") {
      if (body.data.request.text.length > 64000)
        throw new Error("Ending context exceeds its bound");
      stage = "ending_check";
      trace.mark("decision_start");
      if (
        !JSON.parse(body.data.request.text)?.sessionInstructions &&
        decisionsAdapter &&
        decisionsConfig.THINKING_CANVAS_DECISIONS_ENABLED &&
        decisionsConfig.THINKING_CANVAS_DECISIONS_DATA_APPROVED &&
        (decisionsConfig.THINKING_CANVAS_DECISIONS_ENDING ||
          decisionsConfig.THINKING_CANVAS_DECISIONS_SHADOW)
      ) {
        const decisionPromise = decideTurn(
          decisionsAdapter,
          body.data.request.text,
          signal,
          decisionsConfig.THINKING_CANVAS_DECISIONS_DATA_APPROVED,
        ).catch(() => null);
        const decision = decisionsConfig.THINKING_CANVAS_DECISIONS_SHADOW
          ? null
          : await decisionPromise;
        if (decisionsConfig.THINKING_CANVAS_DECISIONS_SHADOW)
          drainShadow = async () => {
            const shadow = await decisionPromise;
            console.info("Decisions ending shadow", {
              available: shadow !== null,
            });
          };
        await stillAllowed();
        if (
          decision &&
          decisionsConfig.THINKING_CANVAS_DECISIONS_ENDING &&
          !decisionsConfig.THINKING_CANVAS_DECISIONS_SHADOW
        ) {
          trace.mark("decision_end");
          taskStatus = "completed";
          await db
            .from("voice_delegations")
            .update({ provider: "openai", model: "gpt-6-luna" })
            .eq("id", taskId);
          return Response.json(
            {
              completed: true,
              endSession: decision.end,
              canvasAction: decision.canvasAction,
              text: "",
              taskId,
            },
            { headers: { "Cache-Control": "no-store" } },
          );
        }
      }
      units = null;
      const result = await voiceProvider().responses.create(
        voiceEndingRequest(
          config.OPENAI_RESPONSES_MODEL,
          body.data.request.text,
        ),
        { signal },
      );
      await drainShadow?.();
      drainShadow = undefined;
      if (result.usage) {
        const responseUnits = voiceBackendUnits(
          config.OPENAI_RESPONSES_MODEL,
          result.usage.input_tokens,
          result.usage.output_tokens,
          result.usage.input_tokens_details,
        );
        units =
          decisionUnknownUsage || responseUnits === null
            ? null
            : decisionChargedUnits + responseUnits;
        await db
          .from("voice_delegations")
          .update({
            model: config.OPENAI_RESPONSES_MODEL,
            input_tokens: result.usage.input_tokens,
            output_tokens: result.usage.output_tokens,
          })
          .eq("id", taskId);
      }
      trace.mark("decision_end");
      await stillAllowed();
      const decision = z
        .strictObject({
          reason: z.string(),
          end: z.boolean(),
          canvasAction: z.boolean(),
          readyToEnd: z.boolean().default(false),
          visibleOnly: z.boolean().default(false),
        })
        .parse(JSON.parse(result.output_text));
      taskStatus = "completed";
      return Response.json(
        {
          completed: true,
          endSession: decision.end,
          canvasAction: decision.canvasAction,
          visibleOnly: decision.visibleOnly,
          readyToEnd:
            decision.readyToEnd && !decision.end && !decision.canvasAction,
          text: "",
          taskId,
        },
        { headers: { "Cache-Control": "no-store" } },
      );
    }
    const auth = await createClient();
    stage = "create_comment";
    const comment = await auth.rpc("create_comment_thread", {
      target_canvas_id: canvasId,
      target_client_command_id: taskId,
      target_body:
        body.data.request.kind === "conversation"
          ? VOICE_CONVERSATION_MARKER
          : body.data.request.text,
      target_object_ids: [],
      target_anchor_x: 0,
      target_anchor_y: 0,
      target_ordered_context_ids: [],
      target_include_primary_ai: true,
    });
    runId = comment.data?.[0]?.ai_run_id;
    if (comment.error || !runId)
      throw new Error("Task comment could not be created");
    await db
      .from("voice_delegations")
      .update({ ai_run_id: runId, model: config.OPENAI_RESPONSES_MODEL })
      .eq("id", taskId);
    let responsesAttempted = false;
    const responsesGateway = new OpenAiPrimaryAiGateway({
      compactProjection: executionConfig.THINKING_CANVAS_AI_OPTIMIZED_EXECUTION,
      reasoningEffort: executionConfig.THINKING_CANVAS_AI_OPTIMIZED_EXECUTION
        ? "low"
        : undefined,
      model: config.OPENAI_RESPONSES_MODEL,
      maxOutputTokens: VOICE_RESPONSE_MAX_TOKENS,
      timeoutMs: VOICE_CANVAS_TIMEOUT_MS,
      client: {
        async create(input, options) {
          stage = "provider_request_preflight";
          requestBytes = new TextEncoder().encode(JSON.stringify(input)).length;
          if (
            responsesAttempted ||
            requestBytes > VOICE_REQUEST_MAX_BYTES ||
            (voiceBackendReservationUnits(
              config.OPENAI_RESPONSES_MODEL,
              requestBytes,
              input.max_output_tokens ?? VOICE_RESPONSE_MAX_TOKENS,
            ) ?? Infinity) +
              decisionChargedUnits >
              1_200_000 ||
            (input.max_output_tokens ?? Infinity) > VOICE_RESPONSE_MAX_TOKENS
          )
            throw new Error("Voice request exceeds its reserved bound");
          await stillAllowed();
          stage = "provider_request";
          trace.mark("fallback_start");
          responsesAttempted = true;
          units = null;
          const result = await voiceProvider()
            .responses.create(input, {
              ...options,
              timeout: VOICE_CANVAS_TIMEOUT_MS,
            })
            .catch((error) => {
              if (
                error instanceof OpenAI.APIError &&
                [400, 401, 403, 404, 422, 429].includes(error.status ?? 0)
              )
                units = decisionUnknownUsage ? null : decisionChargedUnits;
              throw error;
            });
          stage = "apply_canvas_result";
          trace.mark("fallback_end");
          if (result.usage) {
            const responseUnits = voiceBackendUnits(
              config.OPENAI_RESPONSES_MODEL,
              result.usage.input_tokens,
              result.usage.output_tokens,
              result.usage.input_tokens_details,
            );
            units =
              decisionUnknownUsage || responseUnits === null
                ? null
                : decisionChargedUnits + responseUnits;
            await db
              .from("voice_delegations")
              .update({
                input_tokens: result.usage.input_tokens,
                output_tokens: result.usage.output_tokens,
              })
              .eq("id", taskId);
          }
          return result;
        },
        stream() {
          throw new Error("Streaming is outside this bounded voice request");
        },
      },
    });
    const instructionOnly =
      body.data.request.kind === "conversation" &&
      (() => {
        try {
          const c = JSON.parse(body.data.request.text);
          return (
            c.startupInstructionRequest || c.instructionContinuationRequest
          );
        } catch {
          return false;
        }
      })();
    const gateway = body.data.nativeDecision
      ? new NativeDecisionsGateway(
          responsesGateway,
          body.data.nativeDecision,
          (stage, scores) =>
            console.info(
              "Native canvas routing",
              JSON.stringify({ taskId, stage, ...(scores ? { scores } : {}) }),
            ),
          decisionsConfig,
          body.data.request.kind === "conversation"
            ? body.data.request.text
            : undefined,
        )
      : decisionsAdapter && !instructionOnly
        ? new DecisionsPrimaryGateway(
            responsesGateway,
            decisionsAdapter,
            decisionsConfig,
            (outcome) => console.info("Decisions canvas shadow", { outcome }),
            body.data.request.kind === "conversation"
              ? body.data.request.text
              : undefined,
            (event) =>
              console.info("Decisions canvas routing", { taskId, ...event }),
          )
        : responsesGateway;
    if (!decisionsAdapter)
      console.info("Decisions canvas routing", {
        taskId,
        reason: "adapter_not_configured",
      });
    if (gateway instanceof DecisionsPrimaryGateway)
      drainShadow = () => gateway.drainShadow();
    stage = "canvas_workflow";
    const completed = await completeAiRun(
      { runId, canvasId },
      {
        signal,
        readOnly: body.data.request.kind === "question",
        voiceTaskId: taskId,
        voiceSelectedObjectIds: session.data?.selected_object_ids ?? [],
        onCheckpoint: (checkpoint) => {
          stage = checkpoint;
          if (
            checkpoint === "run_owner_verified" ||
            checkpoint === "access_verified" ||
            checkpoint === "context_loaded" ||
            checkpoint === "state_reconstructed" ||
            checkpoint === "budget_reserved"
          )
            trace.mark(checkpoint);
          if (checkpoint === "projection_ready") trace.mark("projection");
          if (checkpoint === "validate_reply_references")
            trace.mark("validation");
          if (checkpoint.startsWith("apply_")) trace.mark("mutation");
        },
        voiceSessionElapsedSeconds: conversationElapsedSeconds(
          session.data.started_at,
        ),
        voiceConversation:
          body.data.request.kind === "conversation"
            ? body.data.request.text
            : undefined,
        gateway,
        beforeComplete: stillAllowed,
      },
    );
    trace.mark("persistence_ack");
    // Independent reads; neither can authorize a response without the other.
    const [, reply, runMetadata] = await Promise.all([
      stillAllowed(),
      auth
        .from("comment_replies")
        .select("body")
        .eq("id", completed.replyId)
        .single(),
      db.from("ai_runs").select("model").eq("id", runId).single(),
    ]);
    if (runMetadata.data?.model)
      await db
        .from("voice_delegations")
        .update({ provider: "openai", model: runMetadata.data.model })
        .eq("id", taskId);
    if (reply.error) throw new Error("Verified reply unavailable");
    trace.mark("report_eligible");
    taskStatus = "completed";
    return Response.json(
      {
        completed: true,
        text: reply.data.body,
        taskId,
        visibleActionOnly:
          "visibleActionOnly" in completed &&
          completed.visibleActionOnly === true,
        conversationalTargetIds:
          "conversationalTargetIds" in completed
            ? completed.conversationalTargetIds
            : [],
        endSession: "endSession" in completed && completed.endSession === true,
        reportBeforeEnding:
          "reportBeforeEnding" in completed &&
          completed.reportBeforeEnding === true,
        clarificationQuestion:
          "clarificationQuestion" in completed
            ? completed.clarificationQuestion
            : null,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    console.warn("Voice delegation ended without a result", {
      taskId,
      stage,
      requestBytes,
      ...delegationDiagnostic(error),
      errorName: error instanceof Error ? error.name : "UnknownError",
      visualIssues:
        error instanceof Error && error.name === "AiVisualQualityError"
          ? [
              ...new Set(
                error.message.match(
                  /minimum_bounds|text_clipped|text_contrast|overlap|spacing|start_target_missing|end_target_missing/g,
                ) ?? [],
              ),
            ]
          : undefined,
    });
    taskStatus = signal.aborted ? "cancelled" : "failed";
    if (runId) {
      if (signal.aborted)
        await cancelAiRun({ canvasId, runId }).catch(() => undefined);
      else
        await failAiRun(runId, "voice_request_failed").catch(() => undefined);
    }
    return Response.json(
      { error: "The canvas request did not complete.", taskId },
      { status: 502 },
    );
  } finally {
    clearInterval(watchdog);
    await drainShadow?.();
    await db.rpc("finish_voice_delegation", {
      target_id: taskId,
      target_status: taskStatus,
      target_units: units,
    });
    console.info(
      "Voice execution phases",
      trace.export({
        sessionId: body.data.sessionId,
        taskId,
        ...(runId ? { runId } : {}),
        arm: body.data.nativeDecision
          ? "OpenAI-Decisions-Native"
          : decisionsConfig.THINKING_CANVAS_DECISIONS_ENABLED &&
              !decisionsConfig.THINKING_CANVAS_DECISIONS_SHADOW
            ? "OpenAI-Decisions"
            : executionConfig.THINKING_CANVAS_AI_OPTIMIZED_EXECUTION
              ? config.OPENAI_RESPONSES_MODEL === "gpt-6-luna"
                ? "C"
                : "B"
              : "A",
        outcome:
          taskStatus === "completed"
            ? "completed"
            : taskStatus === "cancelled"
              ? "cancelled"
              : "failed",
      }),
    );
  }
}
