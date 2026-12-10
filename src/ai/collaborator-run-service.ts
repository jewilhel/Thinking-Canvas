import { validateVoiceName } from "@/voice/preferred-name";
import { organizeCanvasCommands } from "@/ai/organize-canvas";
import "server-only";
import {
  executableToolCalls,
  visibleVoiceSuccess,
} from "./executable-tool-calls";
import {
  validateCanvasNavigation,
  type CanvasNavigation,
} from "./canvas-navigation";
import {
  buildConversationDocumentUpdate,
  conversationDocumentBody,
} from "./conversation-document";
import {
  LIVE_CONVERSATION_MAX_CHARACTERS,
  voiceConversationInstruction,
} from "@/voice/live-delegation-contract";
import { prepareCanvasNarration } from "@/stories/narration-audio-service";

import { z } from "zod";
import * as Y from "yjs";

import {
  AI_PROJECTION_MAX_SERIALIZED_BYTES,
  type AiProjectionEnvelope,
  aiProjectionEnvelopeSchema,
} from "@/ai/collaborator-contract";
import {
  AI_CANVAS_DESIGN_TOKENS,
  AiVisualQualityError,
  assertNoNewDeterministicVisualDefects,
  deterministicVisualIssueKeys,
} from "@/ai/visual-grounding";
import type { FakeAiScenario } from "@/ai/fake-collaborator-gateway";
import { planDeterministicLayout } from "@/ai/deterministic-layout";
import { commentHistorySummary } from "@/ai/comment-history-summary";
import {
  createPrimaryAiGateway,
  parsePrimaryAiProviderEnvironment,
} from "@/ai/primary-ai-gateway-factory";
import {
  type PrimaryAiGateway,
  AI_PROVIDER_ATTEMPT_LIMIT,
  AiProviderOutputError,
  requestPrimaryAiWithRetry,
} from "@/ai/primary-ai-gateway";
import { estimateAiInputTokens } from "@/ai/run-budgets";
import { AI_RUN_STALE_AFTER_MS, throwIfAiRunAborted } from "@/ai/run-deadline";
import {
  buildRepeatedLayoutResult,
  isRepeatedStraightenAndSpaceRequest,
} from "@/ai/repeat-layout-continuity";
import {
  isIntrinsicShapeLabel,
  listCanvasObjectsV2,
  listCanvasGroupsV2,
  projectCanvasCompositions,
} from "@/canvas/canvas-document";
import {
  buildCanvasObjectDetails,
  commentThreadDetailSchema,
  inspectCanvasObjects,
  inspectCommentThreads,
  resolveAiRunSelection,
} from "@/ai/grounding";
import {
  assertReviewChangesWithinScope,
  deriveAiReviewScope,
} from "@/ai/review-scope";
import {
  contextualCommentArgumentsSchema,
  documentChangesArgumentsSchema,
  executeArgumentsSchema,
  proposalArgumentsSchema,
  reviewLayoutArgumentsSchema,
  reviewNewAnnotationsArgumentsSchema,
  reviewNewConnectorsArgumentsSchema,
  reviewNewShapesArgumentsSchema,
  reviewStageArgumentsSchema,
  storySceneArgumentsSchema,
  allowedRunAiToolNames,
  validateAiToolRequest,
} from "@/ai/tool-registry";
import { buildValidatedDocumentEdit } from "@/ai/document-semantic-edit";
import { broadcastAiCanvasUpdate } from "@/ai/realtime-broadcast";
import { plainLanguageAiReply } from "@/ai/reply-copy";
import {
  buildTrustedCanvasUpdate,
  stableAiToolCommandId,
} from "@/ai/trusted-execution";
import {
  validateCanvasProposal,
  validateCanvasReviewRefinement,
  validateCanvasReviewStage,
  validateReviewExplanations,
} from "@/ai/proposals";
import {
  coalesceReviewNewShapeToolCalls,
  materializeReviewNewShapes,
} from "@/ai/new-shape-stage";
import { materializeReviewNewConnectors } from "@/ai/new-connector-stage";
import { materializeReviewNewAnnotations } from "@/ai/new-annotation-stage";
import {
  bytesToPostgresBytea,
  postgresByteaToBytes,
} from "@/collaboration/canvas-document";
import { buildCompactedSnapshot } from "@/collaboration/persistence";
import { buildAiDocumentProjections } from "@/documents/document-ai-projection";
import { framingForStoryObjects } from "@/stories/ai-story-framing";
import {
  currentDocumentRange,
  resolveDocumentRange,
} from "@/documents/document-range";
import { getAuthenticatedUser } from "@/lib/auth/session";
import type { Json } from "@/lib/supabase/database.types";
import { undoAiTransaction } from "@/ai/transaction-service";
import { createClient, createServiceClient } from "@/lib/supabase/server";
import { waitForAiPresentationDelay } from "./execution-delay";
import { compactAiProjection } from "./compact-projection";
import { parseVoiceExecutionEnvironment } from "@/voice/execution-config";

const runRequestSchema = z.strictObject({
  runId: z.uuid(),
  canvasId: z.uuid(),
});

const TARGETED_CAPTURE_RENDERER_VERSION = 1;
const DOCUMENT_PROVIDER_ATTEMPT_LIMIT = 3;

function firstRelatedRow<Row>(value: Row | Row[] | null | undefined) {
  return Array.isArray(value) ? value[0] : (value ?? undefined);
}

async function repeatedLayoutContinuity(input: {
  runId: string;
  commentId: string;
  invokingReplyId: string | null;
  instruction: string;
  sourceInstruction: string;
  sourceObjects: ReturnType<typeof listCanvasObjectsV2>;
}) {
  if (
    !input.invokingReplyId ||
    !isRepeatedStraightenAndSpaceRequest({
      instruction: input.instruction,
      sourceInstruction: input.sourceInstruction,
    })
  ) {
    return null;
  }

  const service = createServiceClient();
  const priorRun = await service
    .from("ai_runs")
    .select("id")
    .eq("invoking_comment_id", input.commentId)
    .is("invoking_reply_id", null)
    .eq("status", "completed")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (priorRun.error || !priorRun.data) return null;

  const priorChangeSet = await service
    .from("ai_change_sets")
    .select("id")
    .eq("ai_run_id", priorRun.data.id)
    .not("transaction_undone_at", "is", null)
    .order("transaction_undone_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (priorChangeSet.error || !priorChangeSet.data) return null;

  const priorChanges = await service
    .from("ai_object_changes")
    .select("object_id")
    .eq("change_set_id", priorChangeSet.data.id)
    .order("created_at", { ascending: true });
  if (priorChanges.error) return null;
  const objectsById = new Map(
    input.sourceObjects.map((object) => [object.id, object]),
  );
  const objects = (priorChanges.data ?? []).flatMap((change) => {
    const object = objectsById.get(change.object_id);
    return object ? [object] : [];
  });
  if (objects.length !== (priorChanges.data ?? []).length) return null;
  return buildRepeatedLayoutResult({ runId: input.runId, objects });
}

export async function completeAiRun(
  input: unknown,
  options: {
    signal?: AbortSignal;
    onStatus?: (status: "projecting" | "thinking" | "applying") => void;
    scenario?: FakeAiScenario;
    readOnly?: boolean;
    /** Server-only metered voice owner; uses the shared scope-aware action registry. */
    voiceTaskId?: string;
    onCheckpoint?: (checkpoint: string) => void;
    /** Volatile context; never stored in the invoking comment or run metadata. */
    voiceConversation?: string;
    voiceSessionElapsedSeconds?: number;
    voiceSelectedObjectIds?: string[];
    gateway?: PrimaryAiGateway;
    beforeComplete?: () => Promise<void>;
  } = {},
) {
  const { runId, canvasId } = runRequestSchema.parse(input);
  const user = await getAuthenticatedUser();
  if (!user) throw new AiRunAccessError("Authentication required.");
  const supabase = await createClient();
  const runResult = await supabase
    .from("ai_runs")
    .select(
      "id,canvas_id,invoking_comment_id,invoking_reply_id,requested_by,idempotency_key,authority_snapshot,ordered_context_ids,status,output_reply_id",
    )
    .eq("id", runId)
    .maybeSingle();
  if (runResult.error || !runResult.data) {
    throw new AiRunAccessError("AI run is not accessible.");
  }
  const run = runResult.data;
  if (run.requested_by !== user.id || run.canvas_id !== canvasId) {
    throw new AiRunAccessError("AI run is not accessible.");
  }
  options.onCheckpoint?.("run_owner_verified");
  // Voice-created requests can only run through their bounded, metered owner.
  // Independent reads after authenticating and verifying the run's ownership.
  // Both checks still finish before starting work or loading canvas context.
  const [voiceTask, accessResult] = await Promise.all([
    createServiceClient()
      .from("voice_delegations")
      .select("id,session_id")
      .eq("id", run.idempotency_key)
      .maybeSingle(),
    supabase.rpc("get_canvas_ai_access", { target_canvas_id: run.canvas_id }),
  ]);
  if (
    voiceTask.error ||
    (options.voiceConversation !== undefined &&
      (!voiceTask.data ||
        options.voiceConversation.length > LIVE_CONVERSATION_MAX_CHARACTERS)) ||
    (voiceTask.data &&
      (options.voiceTaskId !== voiceTask.data.id ||
        !options.gateway ||
        !options.beforeComplete))
  ) {
    throw new AiRunAccessError("Voice requests must use the live task owner.");
  }
  const currentAuthority = accessResult.data?.[0]?.effective_authority;
  if (accessResult.error || !currentAuthority) {
    throw new AiRunAccessError("The primary AI is no longer available.");
  }
  options.onCheckpoint?.("access_verified");
  if (run.status === "completed" && run.output_reply_id) {
    return { runId: run.id, replyId: run.output_reply_id, status: run.status };
  }
  if (
    !(
      ["queued", "projecting", "thinking", "tool_pending", "applying"] as const
    ).includes(run.status as never) ||
    !run.invoking_comment_id
  ) {
    throw new AiRunConflictError("AI run is not queued.");
  }
  // Authorization is already verified. Starting the run and loading its RLS-protected
  // context are independent; both must succeed before projection or provider work.
  const startRun =
    run.status === "queued"
      ? supabase.rpc("start_ai_run", { target_run_id: run.id })
      : Promise.resolve({ error: null });
  options.onStatus?.("projecting");

  const [
    started,
    commentResult,
    replyResult,
    snapshotResult,
    updatesResult,
    threadsResult,
  ] = await Promise.all([
    startRun,
    supabase
      .from("comments")
      .select(
        "id,body,status,anchor_x,anchor_y,comment_targets(target_object_id,target_order),comment_document_targets(document_object_id,relative_anchor,relative_head,quoted_text,include_document_context,include_selected_text_context),comment_scene_targets(scene_id)",
      )
      .eq("id", run.invoking_comment_id)
      .maybeSingle(),
    run.invoking_reply_id
      ? supabase
          .from("comment_replies")
          .select("id,body")
          .eq("id", run.invoking_reply_id)
          .maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    supabase
      .from("canvas_snapshots")
      .select("version,last_sequence,state,state_hash")
      .eq("canvas_id", run.canvas_id)
      .order("version", { ascending: false })
      .limit(1)
      .maybeSingle(),
    supabase
      .from("canvas_updates")
      .select("sequence,update_data")
      .eq("canvas_id", run.canvas_id)
      .order("sequence", { ascending: true }),
    supabase
      .from("comments")
      .select(
        "id,body,status,author_kind,author_key,created_at,updated_at,comment_targets(target_object_id,target_order),comment_document_targets(document_object_id,relative_anchor,relative_head,quoted_text,include_document_context,include_selected_text_context),comment_thread_participants(participant_kind,participant_user_id,participant_ai_key),comment_replies(id,author_kind,author_key,body,created_at,updated_at),comment_prompts(kind,comment_responses(value))",
      )
      .eq("canvas_id", run.canvas_id)
      .in("status", ["open", "resolved"])
      .order("created_at", { ascending: true }),
  ]);
  if (started.error) throw new AiRunConflictError(started.error.message);
  if (
    commentResult.error ||
    !commentResult.data ||
    commentResult.data.status !== "open" ||
    replyResult.error ||
    snapshotResult.error ||
    updatesResult.error ||
    threadsResult.error
  ) {
    throw new AiRunConflictError("AI context is no longer available.");
  }
  options.onCheckpoint?.("context_loaded");

  const compacted = await buildCompactedSnapshot(
    snapshotResult.data
      ? {
          version: snapshotResult.data.version,
          lastSequence: snapshotResult.data.last_sequence,
          state: postgresByteaToBytes(snapshotResult.data.state),
          stateHash: snapshotResult.data.state_hash,
        }
      : null,
    (updatesResult.data ?? []).map((row) => ({
      sequence: row.sequence,
      update: postgresByteaToBytes(row.update_data),
    })),
  );
  const sourceObjects = listCanvasObjectsV2(compacted.document);
  options.onCheckpoint?.("state_reconstructed");
  const sourceDocumentTarget = firstRelatedRow(
    commentResult.data.comment_document_targets,
  );
  const sourceSceneTarget = firstRelatedRow(
    commentResult.data.comment_scene_targets,
  );
  const instruction =
    options.voiceConversation !== undefined
      ? voiceConversationInstruction(
          options.voiceConversation,
          options.voiceSessionElapsedSeconds,
        )
      : (replyResult.data?.body ?? commentResult.data.body);
  const allowedToolNames = allowedRunAiToolNames({
    authority: currentAuthority,
    readOnly: Boolean(options.readOnly),
    voice: Boolean(voiceTask.data),
    scope: sourceDocumentTarget
      ? "document"
      : sourceSceneTarget
        ? "scene"
        : "canvas",
  });
  const sourceDocumentRange = sourceDocumentTarget
    ? currentDocumentRange(compacted.document, {
        documentObjectId: sourceDocumentTarget.document_object_id,
        anchor: sourceDocumentTarget.relative_anchor,
        head: sourceDocumentTarget.relative_head,
        quote: sourceDocumentTarget.quoted_text,
      })
    : null;
  const aiDocumentRange =
    sourceDocumentTarget?.include_selected_text_context === false
      ? null
      : sourceDocumentRange;
  if (
    sourceDocumentTarget &&
    !sourceObjects.some(
      (object) =>
        object.id === sourceDocumentTarget.document_object_id &&
        object.type === "document" &&
        object.canvasId === run.canvas_id,
    )
  ) {
    throw new AiRunConflictError(
      "The targeted document is no longer available in this canvas.",
    );
  }
  const compositionParentIds = new Map(
    sourceObjects.flatMap((object) =>
      isIntrinsicShapeLabel(object) && object.parentId
        ? [[object.id, object.parentId] as const]
        : [],
    ),
  );
  const sourceTargetObjectIds = [...commentResult.data.comment_targets]
    .sort((left, right) => left.target_order - right.target_order)
    .map((target) => target.target_object_id);
  const reviewScope = sourceSceneTarget
    ? { kind: "world_space" as const, objectIds: [] as string[] }
    : deriveAiReviewScope({
        targetObjectIds: sourceTargetObjectIds,
        orderedContextIds: run.ordered_context_ids,
        hasCanvasAnchor:
          commentResult.data.anchor_x !== null &&
          commentResult.data.anchor_y !== null,
      });
  const selectedObjectIds = resolveAiRunSelection({
    canvasId: run.canvas_id,
    objects: sourceObjects,
    orderedContextIds: run.ordered_context_ids,
    voiceTaskVerified: !!voiceTask.data,
    voiceSelectedObjectIds: options.voiceSelectedObjectIds,
  });

  const objectDetails = buildCanvasObjectDetails(run.canvas_id, sourceObjects);
  const objects = objectDetails.map((object) => ({
    id: object.id,
    type: object.type,
    summary: object.summary,
    geometry: object.geometry,
    groupId: object.groupId,
    orderIndex: object.orderIndex,
    relationshipIds: object.relationshipIds,
    state: object.state,
    visual: object.visual,
  }));
  const threadDetails = (threadsResult.data ?? []).map((thread) => {
    const prompt = thread.comment_prompts?.[0];
    const documentTarget = firstRelatedRow(thread.comment_document_targets);
    return commentThreadDetailSchema.parse({
      id: thread.id,
      status: thread.status,
      body: thread.body,
      authorKind: thread.author_kind,
      authorKey: thread.author_key,
      targetObjectIds: [...thread.comment_targets]
        .sort((left, right) => left.target_order - right.target_order)
        .map((target) => target.target_object_id),
      documentRange:
        documentTarget &&
        (thread.id !== run.invoking_comment_id ||
          documentTarget.include_selected_text_context !== false)
          ? {
              documentObjectId: documentTarget.document_object_id,
              quote: currentDocumentRange(compacted.document, {
                anchor: documentTarget.relative_anchor,
                head: documentTarget.relative_head,
                quote: documentTarget.quoted_text,
              }).quote,
              detached: resolveDocumentRange(compacted.document, {
                anchor: documentTarget.relative_anchor,
                head: documentTarget.relative_head,
                quote: documentTarget.quoted_text,
              }).detached,
            }
          : null,
      participantKeys: thread.comment_thread_participants
        .map((participant) =>
          participant.participant_kind === "ai"
            ? participant.participant_ai_key
            : participant.participant_user_id,
        )
        .filter((key): key is string => key !== null)
        .sort(),
      createdAt: thread.created_at,
      updatedAt: thread.updated_at,
      replies: thread.comment_replies.map((reply) => ({
        id: reply.id,
        authorKind: reply.author_kind,
        authorKey: reply.author_key,
        body: reply.body,
        createdAt: reply.created_at,
        updatedAt: reply.updated_at,
      })),
      prompt: prompt
        ? {
            kind: prompt.kind,
            responses: prompt.comment_responses.map(
              (response) => response.value,
            ),
          }
        : null,
    });
  });
  const commentThreads = threadDetails.map((thread) => ({
    id: thread.id,
    status: thread.status,
    targetObjectIds: thread.targetObjectIds,
    documentRange: thread.documentRange,
    summary: commentHistorySummary(thread),
    participantKeys: thread.participantKeys,
    createdAt: thread.createdAt,
    updatedAt: thread.updatedAt,
  }));
  const objectInspection = inspectCanvasObjects(objectDetails, {
    tool: "inspect_canvas_objects",
    cursor: 0,
    limit: 25,
  });
  const threadInspection = inspectCommentThreads(threadDetails, {
    tool: "inspect_comment_threads",
    cursor: 0,
    limit: 25,
  });
  const projectedObjects = sourceDocumentTarget
    ? sourceDocumentTarget.include_document_context
      ? objects.filter(
          (object) => object.id === sourceDocumentTarget.document_object_id,
        )
      : []
    : objects;
  const projectedThreads = sourceDocumentTarget
    ? commentThreads.filter((thread) => thread.id === run.invoking_comment_id)
    : commentThreads;
  const projectionBase = {
    version: 2 as const,
    canvasId: run.canvas_id,
    objects: projectedObjects,
    commentThreads: projectedThreads,
    documents: buildAiDocumentProjections({
      document: compacted.document,
      objects: sourceObjects,
    }).filter(
      (document) =>
        !sourceDocumentTarget ||
        (sourceDocumentTarget.include_document_context &&
          document.objectId === sourceDocumentTarget.document_object_id),
    ),
    designTokens: AI_CANVAS_DESIGN_TOKENS,
    truncated: false,
  };
  const serializedBytes = new TextEncoder().encode(
    JSON.stringify(
      parseVoiceExecutionEnvironment(process.env)
        .THINKING_CANVAS_AI_OPTIMIZED_EXECUTION
        ? compactAiProjection(projectionBase)
        : projectionBase,
    ),
  ).length;
  if (serializedBytes > AI_PROJECTION_MAX_SERIALIZED_BYTES) {
    throw new AiRunConflictError(
      "This canvas is too large for a grounded AI response.",
    );
  }
  const projection: AiProjectionEnvelope = aiProjectionEnvelopeSchema.parse({
    ...projectionBase,
    serializedBytes,
  });
  const continuityResult =
    options.readOnly || voiceTask.data
      ? null
      : await repeatedLayoutContinuity({
          runId: run.id,
          commentId: run.invoking_comment_id,
          invokingReplyId: run.invoking_reply_id,
          instruction,
          sourceInstruction: commentResult.data.body,
          sourceObjects,
        });
  options.onStatus?.("thinking");
  let gatewayResult = continuityResult;
  let providerAttemptCount = 0;
  const gateway = options.gateway ?? createPrimaryAiGateway();
  const providerAttemptLimit =
    options.readOnly || voiceTask.data
      ? 1
      : sourceDocumentTarget
        ? DOCUMENT_PROVIDER_ATTEMPT_LIMIT
        : AI_PROVIDER_ATTEMPT_LIMIT;
  const reviewVisualChange =
    continuityResult || voiceTask.data
      ? undefined
      : gateway.reviewVisualChange?.bind(gateway);
  const gatewayInput = {
    invocation: {
      runId: run.id,
      canvasId: run.canvas_id,
      commentId: run.invoking_comment_id,
      replyId: run.invoking_reply_id,
      requestedBy: run.requested_by,
      idempotencyKey: run.idempotency_key,
      authority: currentAuthority,
      instruction,
      selectedPathIds: selectedObjectIds,
      reviewContext: {
        kind: reviewScope.kind,
        objectIds: reviewScope.objectIds,
        canvasAnchor:
          commentResult.data.anchor_x !== null &&
          commentResult.data.anchor_y !== null
            ? {
                x: commentResult.data.anchor_x,
                y: commentResult.data.anchor_y,
              }
            : null,
      },
    },
    projection,
    allowedToolNames,
    scenario: options.scenario,
    signal: options.signal,
  };
  if (!gatewayResult) {
    options.onCheckpoint?.("projection_ready");
    const providerConfig = parsePrimaryAiProviderEnvironment(process.env);
    const estimatedInputTokens = estimateAiInputTokens({
      instruction,
      projectionSerializedBytes: projection.serializedBytes,
    });
    const reservationResult = await createServiceClient().rpc(
      "reserve_ai_run_budget",
      {
        target_run_id: run.id,
        target_requester_id: run.requested_by,
        target_input_tokens: Math.min(
          1_000_000,
          estimatedInputTokens * providerAttemptLimit,
        ),
        target_output_tokens: Math.min(
          16_000,
          providerConfig.OPENAI_RESPONSES_MAX_OUTPUT_TOKENS *
            providerAttemptLimit,
        ),
      },
    );
    if (reservationResult.error || !reservationResult.data?.[0]) {
      const message =
        reservationResult.error?.message ??
        "The AI request budget is unavailable.";
      if (reservationResult.error?.code === "P0001") {
        throw new AiRunLimitError(message);
      }
      throw new AiRunConflictError(message);
    }
    options.onCheckpoint?.("budget_reserved");
    await waitForAiPresentationDelay(
      parseVoiceExecutionEnvironment(process.env)
        .THINKING_CANVAS_AI_OPTIMIZED_EXECUTION
        ? 0
        : 1200,
      options.signal,
    );
    throwIfAiRunAborted(options.signal);
    const requested = await requestPrimaryAiWithRetry(
      gateway,
      gatewayInput,
      providerAttemptLimit,
    );
    gatewayResult = requested.result;
    providerAttemptCount = requested.attemptCount;
  }
  if (gatewayResult.status !== "completed") {
    throw new AiRunConflictError("The AI collaborator run did not complete.");
  }
  const objectIds = new Set(projection.objects.map((object) => object.id));
  let toolCalls: typeof gatewayResult.toolCalls;
  try {
    toolCalls = coalesceReviewNewShapeToolCalls(gatewayResult.toolCalls);
  } catch {
    throw new AiProviderOutputError();
  }
  if (options.readOnly && toolCalls.length) throw new AiProviderOutputError();
  toolCalls = executableToolCalls(toolCalls, !!voiceTask.data);
  let clarificationQuestion: string | null = null;
  let endSession = false;
  const isNewObjectReview = toolCalls.some(
    (toolCall) =>
      toolCall.toolName === "stage_new_shapes" ||
      toolCall.toolName === "stage_new_connectors" ||
      toolCall.toolName === "stage_new_annotations",
  );
  options.onCheckpoint?.("validate_reply_references");
  const groundedEvidence = gatewayResult.reply.evidence.filter((reference) =>
    objectIds.has(reference.objectId),
  );
  const groundedContextualTargetObjectIds =
    gatewayResult.reply.contextualTargetObjectIds.filter((objectId) =>
      objectIds.has(objectId),
    );
  if (
    !isNewObjectReview &&
    (groundedEvidence.length !== gatewayResult.reply.evidence.length ||
      groundedContextualTargetObjectIds.length !==
        gatewayResult.reply.contextualTargetObjectIds.length)
  ) {
    throw new AiRunConflictError(
      "The AI response referenced an unavailable object.",
    );
  }
  const contextualToolResults: Array<{
    callKey: string;
    commentId: string;
    created: boolean;
    targetObjectIds: string[];
  }> = [];
  const proposalToolResults: Array<{
    callKey: string;
    commandTypes: string[];
    affectedObjectIds: string[];
    created: boolean;
  }> = [];
  const reviewStageToolResults: Array<{
    callKey: string;
    changeSetId: string;
    objectChangeCount: number;
    commandTypes: string[];
    affectedObjectIds: string[];
    activationSequence: number;
    created: boolean;
  }> = [];
  const trustedExecutionResults: Array<{
    callKey: string;
    commandTypes: string[];
    affectedObjectIds: string[];
    commandId: string;
    sequence: number;
    created: boolean;
  }> = [];
  const storyToolResults: Array<{
    callKey: string;
    action: "create" | "update_current";
    sceneId: string;
    created: boolean;
  }> = [];
  let successfulVoiceUndo = false;
  let incompleteVoiceUndo = false;
  const navigationTools: CanvasNavigation[] = [];
  const replySections = [plainLanguageAiReply(gatewayResult.reply.body)];
  for (const toolCall of toolCalls) {
    let validatedTool: ReturnType<typeof validateAiToolRequest>;
    try {
      validatedTool = validateAiToolRequest({
        authority: currentAuthority,
        toolName: toolCall.toolName,
        arguments: toolCall.arguments,
      });
    } catch {
      throw new AiProviderOutputError();
    }
    options.onCheckpoint?.(`apply_${validatedTool.toolName}`);
    if (validatedTool.toolName === "create_conversation_document") {
      const args = validatedTool.arguments as {
        kind: string;
        text: string;
        destinationDocumentId?: string | null;
      };
      if (args.destinationDocumentId) {
        if (!voiceTask.data || !options.voiceConversation)
          throw new AiRunConflictError(
            "Conversation documents require an active voice request.",
          );
        const body = conversationDocumentBody(args, options.voiceConversation);
        const lines = body.split("\n");
        const blocks = lines.length <= 250 ? lines : [body];
        validatedTool = validateAiToolRequest({
          authority: currentAuthority,
          toolName: "stage_document_changes",
          arguments: {
            documentObjectId: args.destinationDocumentId,
            summary: "Updated the requested conversation document.",
            whatChanged:
              "Replaced its body with the requested conversation content.",
            why: "Explicitly requested during voice conversation.",
            operations: [
              {
                kind: "replace_document",
                blocks: blocks.map((text) => ({
                  kind: "paragraph",
                  text,
                  format: "plain",
                })),
              },
            ],
          },
        });
      }
    }
    if (validatedTool.toolName === "navigate_canvas") {
      navigationTools.push(
        validateCanvasNavigation(validatedTool.arguments, sourceObjects),
      );
      continue;
    }
    if (validatedTool.toolName === "remember_voice_name") {
      if (!voiceTask.data || !options.voiceConversation)
        throw new AiRunConflictError("Name memory requires a voice request.");
      const preference = validateVoiceName(
        validatedTool.arguments,
        options.voiceConversation,
      );
      const result =
        preference.action === "forget"
          ? await supabase
              .from("voice_user_preferences")
              .delete()
              .eq("user_id", user.id)
          : await supabase
              .from("voice_user_preferences")
              .upsert({ user_id: user.id, preferred_name: preference.name });
      if (result.error)
        throw new AiRunConflictError("The name preference could not be saved.");
      replySections.push(
        preference.action === "forget"
          ? "Your remembered first name has been removed. Future voice sessions will use a neutral greeting."
          : `Your preferred first name, ${preference.name}, is saved privately for future voice sessions on your account.`,
      );
      continue;
    }
    if (validatedTool.toolName === "end_voice_session") {
      if (!voiceTask.data)
        throw new AiRunConflictError("Ending requires a voice request.");
      endSession = true;
      continue;
    }
    if (validatedTool.toolName === "ask_voice_clarification") {
      if (!voiceTask.data)
        throw new AiRunConflictError("Clarification requires a voice request.");
      clarificationQuestion = (validatedTool.arguments as { question: string })
        .question;
      replySections.splice(0, replySections.length, clarificationQuestion);
      continue;
    }
    if (validatedTool.toolName === "organize_canvas") {
      const organized = await organizeCanvasCommands({
        canvasId: run.canvas_id,
        actorId: run.requested_by,
        arguments: validatedTool.arguments,
        objects: sourceObjects,
        groups: listCanvasGroupsV2(compacted.document),
        runId: run.id,
        callKey: toolCall.callKey,
      });
      const stage = validateCanvasReviewStage({
        document: compacted.document,
        canvasId: run.canvas_id,
        actorId: run.requested_by,
        commands: organized.commands,
      });
      validatedTool = validateAiToolRequest({
        authority: currentAuthority,
        toolName: "stage_canvas_changes",
        arguments: {
          ...organized,
          explanations: stage.objectChanges.map((change) => ({
            objectId: change.objectId,
            whatChanged: organized.summary,
            why: "Requested canvas organization.",
          })),
        },
      });
    }
    const directOrganization =
      validatedTool.toolName === "execute_canvas_commands" &&
      executeArgumentsSchema
        .parse(validatedTool.arguments)
        .commands.some(
          (command) =>
            command.type.startsWith("group.") ||
            [
              "selection.group",
              "selection.ungroup",
              "object.nest",
              "object.detach",
              "icon.nest",
              "icon.detach",
            ].includes(command.type),
        );
    // Share the ordinary action vocabulary while preserving voice-accessible undo.
    if (
      (voiceTask.data || directOrganization) &&
      validatedTool.toolName === "execute_canvas_commands"
    ) {
      const args = executeArgumentsSchema.parse(validatedTool.arguments);
      const stage = validateCanvasReviewStage({
        document: compacted.document,
        canvasId: run.canvas_id,
        actorId: run.requested_by,
        commands: args.commands,
      });
      validatedTool = validateAiToolRequest({
        authority: currentAuthority,
        toolName: "stage_canvas_changes",
        arguments: {
          summary: "Applied the requested canvas changes.",
          commands: args.commands,
          explanations: stage.objectChanges.map((change) => ({
            objectId: change.objectId,
            whatChanged: "Updated this object as requested.",
            why: "Requested by the participant.",
          })),
        },
      });
    } else if (
      voiceTask.data &&
      validatedTool.toolName === "execute_document_changes"
    ) {
      validatedTool = validateAiToolRequest({
        authority: currentAuthority,
        toolName: "stage_document_changes",
        arguments: validatedTool.arguments,
      });
    }
    if (validatedTool.toolName === "manage_comment_thread") {
      if (!voiceTask.data || !options.beforeComplete)
        throw new AiRunConflictError(
          "Comment actions require a voice request.",
        );
      const args = validatedTool.arguments as {
        action: string;
        commentId: string | null;
        body: string;
      };
      if (
        args.action !== "create" &&
        !threadDetails.some((thread) => thread.id === args.commentId)
      )
        throw new AiRunConflictError(
          "The target comment was not in the current canvas context.",
        );
      await options.beforeComplete();
      options.signal?.throwIfAborted();
      const result = await supabase.rpc("manage_voice_comment", {
        target_run_id: run.id,
        target_call_key: toolCall.callKey,
        target_command_id: await stableAiToolCommandId({
          runId: run.id,
          callKey: toolCall.callKey,
        }),
        target_action: args.action,
        target_comment_id: args.commentId,
        target_body: args.body,
      });
      if (result.error) throw new AiRunConflictError(result.error.message);
      replySections.push(
        {
          create: "Created the canvas comment.",
          reply: "Added your reply to the comment.",
          resolve: "Resolved the comment.",
          dismiss: "Dismissed the comment.",
          reopen: "Reopened the comment.",
          delete: "Deleted the comment and its thread.",
        }[args.action] ?? "Updated the comment.",
      );
      continue;
    }
    if (validatedTool.toolName === "undo_last_ai_change") {
      if (!voiceTask.data || !options.beforeComplete)
        throw new AiRunConflictError(
          "Voice undo requires an active voice request.",
        );
      const idempotencyKey = await stableAiToolCommandId({
        runId: run.id,
        callKey: toolCall.callKey,
      });
      const retried = await supabase
        .from("ai_change_sets")
        .select("id")
        .eq("canvas_id", run.canvas_id)
        .eq("transaction_undone_by", run.requested_by)
        .eq("transaction_undo_idempotency_key", idempotencyKey)
        .maybeSingle();
      if (retried.error)
        throw new AiRunConflictError("The previous undo could not be checked.");
      const latest = retried.data
        ? retried
        : await supabase
            .from("ai_change_sets")
            .select("id,ai_runs!inner(requested_by)")
            .eq("canvas_id", run.canvas_id)
            .eq("ai_runs.requested_by", run.requested_by)
            .eq("status", "applied")
            .is("transaction_undone_at", null)
            .not("activation_sequence", "is", null)
            .order("activation_sequence", { ascending: false })
            .limit(1)
            .maybeSingle();
      if (latest.error)
        throw new AiRunConflictError(
          "The latest AI change could not be loaded.",
        );
      if (!latest.data) {
        incompleteVoiceUndo = true;
        replySections.push(
          "There is no remaining undoable AI change from you on this canvas.",
        );
        continue;
      }
      const undo = await undoAiTransaction(
        run.canvas_id,
        { changeSetId: latest.data.id, idempotencyKey },
        {
          runId: run.id,
          beforeCommit: options.beforeComplete,
          signal: options.signal,
        },
      );
      successfulVoiceUndo = true;
      incompleteVoiceUndo ||= undo.conflicts.length > 0;
      replySections.push(
        undo.conflicts.length
          ? "Undid the parts of the last AI change that could be safely reversed. Conflicting later edits were preserved."
          : "Undid your last AI change. Unrelated later edits were preserved.",
      );
      continue;
    }
    if (validatedTool.toolName === "execute_story_scene") {
      if (!sourceSceneTarget) {
        throw new AiRunConflictError(
          "AI story actions require an invoking scene comment.",
        );
      }
      const toolArguments = storySceneArgumentsSchema.parse(
        validatedTool.arguments,
      );
      const targetObjectIds =
        toolArguments.action === "create" ? toolArguments.targetObjectIds : [];
      if (targetObjectIds.some((id) => !objectIds.has(id))) {
        throw new AiRunConflictError(
          "The AI story scene referenced an unavailable object.",
        );
      }
      const framing =
        toolArguments.action === "create"
          ? framingForStoryObjects(sourceObjects, targetObjectIds)
          : null;
      const toolResult = await createServiceClient().rpc(
        "execute_ai_story_scene",
        {
          target_run_id: run.id,
          target_requester_id: run.requested_by,
          target_call_key: toolCall.callKey,
          target_action: toolArguments.action,
          target_scene_id:
            toolArguments.action === "update_current"
              ? sourceSceneTarget.scene_id
              : null,
          target_title: toolArguments.title ?? null,
          target_narration: toolArguments.narration ?? null,
          target_camera: framing ? (framing.camera as unknown as Json) : null,
          target_region: framing ? (framing.target as unknown as Json) : null,
          target_object_ids: targetObjectIds,
        },
      );
      if (toolResult.error || !toolResult.data?.[0]) {
        throw new AiRunConflictError(
          toolResult.error?.message ??
            "The AI story action could not be saved.",
        );
      }
      storyToolResults.push({
        callKey: toolCall.callKey,
        action: toolArguments.action,
        sceneId: toolResult.data[0].scene_id,
        created: toolResult.data[0].created,
      });
      await prepareCanvasNarration(run.canvas_id);
      replySections.push(
        toolArguments.action === "create"
          ? "The new scene is in the story."
          : "The scene title or narration is updated.",
      );
      continue;
    }
    if (
      validatedTool.toolName === "execute_canvas_commands" ||
      validatedTool.toolName === "execute_document_changes"
    ) {
      options.onStatus?.("applying");
      const canvasToolArguments =
        validatedTool.toolName === "execute_canvas_commands"
          ? executeArgumentsSchema.parse(validatedTool.arguments)
          : null;
      const documentToolArguments =
        validatedTool.toolName === "execute_document_changes"
          ? documentChangesArgumentsSchema.parse(validatedTool.arguments)
          : null;
      const service = createServiceClient();
      const commandId = await stableAiToolCommandId({
        runId: run.id,
        callKey: toolCall.callKey,
      });
      const retryResult = await service.rpc("get_ai_canvas_execution_retry", {
        target_run_id: run.id,
        target_requester_id: run.requested_by,
        target_call_key: toolCall.callKey,
        target_command_id: commandId,
      });
      if (retryResult.error) {
        throw new AiRunConflictError(retryResult.error.message);
      }

      let update: Uint8Array;
      let affectedObjectIds: string[];
      let sequence: number;
      let created: boolean;
      if (retryResult.data?.[0]) {
        update = postgresByteaToBytes(retryResult.data[0].update_data);
        affectedObjectIds = retryResult.data[0].affected_object_ids;
        sequence = retryResult.data[0].sequence;
        created = false;
      } else {
        const execution = canvasToolArguments
          ? await buildTrustedCanvasUpdate({
              document: compacted.document,
              canvasId: run.canvas_id,
              actorId: run.requested_by,
              runId: run.id,
              callKey: toolCall.callKey,
              commands: canvasToolArguments.commands,
            })
          : (() => {
              const edit = buildValidatedDocumentEdit({
                document: compacted.document,
                canvasId: run.canvas_id,
                actorId: run.requested_by,
                toolName: "execute_document_changes",
                arguments: documentToolArguments,
                range: aiDocumentRange,
              });
              return {
                commandId,
                update: edit.tentativeUpdate,
                affectedObjectIds: edit.affectedObjectIds,
              };
            })();
        await options.beforeComplete?.();
        options.signal?.throwIfAborted();
        const toolResult = await service.rpc("execute_ai_canvas_commands", {
          target_run_id: run.id,
          target_requester_id: run.requested_by,
          target_call_key: toolCall.callKey,
          target_command_id: execution.commandId,
          target_update_data: bytesToPostgresBytea(execution.update),
          target_affected_object_ids: execution.affectedObjectIds,
          target_expected_sequence: compacted.lastSequence,
        });
        if (toolResult.error || !toolResult.data?.[0]) {
          throw new AiRunConflictError(
            toolResult.error?.message ??
              "The trusted canvas changes could not be applied.",
          );
        }
        update = execution.update;
        affectedObjectIds = execution.affectedObjectIds;
        sequence = toolResult.data[0].sequence;
        created = toolResult.data[0].created;
      }

      await broadcastAiCanvasUpdate({
        canvasId: run.canvas_id,
        sequence,
        update,
      });
      trustedExecutionResults.push({
        callKey: toolCall.callKey,
        commandTypes: canvasToolArguments
          ? canvasToolArguments.commands.map((command) => command.type)
          : documentToolArguments!.operations.map(
              (operation) => `document.${operation.kind}`,
            ),
        affectedObjectIds,
        commandId,
        sequence,
        created,
      });
      replySections.push(
        "The change is on the canvas. Reply with any further adjustments.",
      );
      continue;
    }
    if (
      validatedTool.toolName === "propose_canvas_commands" ||
      validatedTool.toolName === "propose_document_changes"
    ) {
      const canvasToolArguments =
        validatedTool.toolName === "propose_canvas_commands"
          ? proposalArgumentsSchema.parse(validatedTool.arguments)
          : null;
      const documentToolArguments =
        validatedTool.toolName === "propose_document_changes"
          ? documentChangesArgumentsSchema.parse(validatedTool.arguments)
          : null;
      const proposal = canvasToolArguments
        ? validateCanvasProposal({
            document: compacted.document,
            canvasId: run.canvas_id,
            actorId: run.requested_by,
            commands: canvasToolArguments.commands,
          })
        : buildValidatedDocumentEdit({
            document: compacted.document,
            canvasId: run.canvas_id,
            actorId: run.requested_by,
            toolName: "propose_document_changes",
            arguments: documentToolArguments,
            range: aiDocumentRange,
          });
      const toolResult = await createServiceClient().rpc(
        "record_ai_canvas_proposal",
        {
          target_run_id: run.id,
          target_requester_id: run.requested_by,
          target_call_key: toolCall.callKey,
          target_affected_object_ids: proposal.affectedObjectIds,
          target_expected_sequence: compacted.lastSequence,
        },
      );
      if (toolResult.error || !toolResult.data?.[0]) {
        throw new AiRunConflictError(
          toolResult.error?.message ?? "The proposal could not be recorded.",
        );
      }
      proposalToolResults.push({
        callKey: toolCall.callKey,
        commandTypes: canvasToolArguments
          ? proposal.commandTypes
          : documentToolArguments!.operations.map(
              (operation) => `document.${operation.kind}`,
            ),
        affectedObjectIds: proposal.affectedObjectIds,
        created: toolResult.data[0].created,
      });
      replySections.push(
        "The proposal did not change the canvas. Reply if you want me to apply or adjust it.",
      );
      continue;
    }
    if (validatedTool.toolName === "stage_document_changes") {
      if (!voiceTask.data && reviewStageToolResults.length > 0) {
        throw new AiRunConflictError(
          "One AI run may create only one reviewable change set.",
        );
      }
      const toolArguments = documentChangesArgumentsSchema.parse(
        validatedTool.arguments,
      );
      const edit = buildValidatedDocumentEdit({
        document: compacted.document,
        canvasId: run.canvas_id,
        actorId: run.requested_by,
        toolName: "stage_document_changes",
        arguments: toolArguments,
        range: aiDocumentRange,
      });
      assertReviewChangesWithinScope({
        scope: reviewScope,
        changes: edit.objectChanges,
        parentIdsByObjectId: compositionParentIds,
      });
      const expectedObjectExplanationIds = edit.objectChanges
        .map((change) => change.objectId)
        .filter((objectId) => objectId !== edit.documentObjectId)
        .sort();
      const suppliedObjectExplanationIds = toolArguments.objectExplanations
        .map((explanation) => explanation.objectId)
        .sort();
      if (
        expectedObjectExplanationIds.length !==
          suppliedObjectExplanationIds.length ||
        expectedObjectExplanationIds.some(
          (objectId, index) => objectId !== suppliedObjectExplanationIds[index],
        )
      ) {
        throw new AiRunConflictError(
          "Document object explanations must match every changed internal object.",
        );
      }
      const service = createServiceClient();
      await options.beforeComplete?.();
      options.signal?.throwIfAborted();
      const toolResult = await service.rpc("stage_ai_canvas_changes", {
        target_run_id: run.id,
        target_requester_id: run.requested_by,
        target_call_key: toolCall.callKey,
        target_summary: toolArguments.summary,
        target_changes: JSON.parse(JSON.stringify(edit.objectChanges)) as Json,
        target_expected_sequence: compacted.lastSequence,
      });
      if (toolResult.error || !toolResult.data?.[0]) {
        throw new AiRunConflictError(
          toolResult.error?.message ?? "The document edit could not be saved.",
        );
      }
      const changeSetId = toolResult.data[0].change_set_id;
      const undoResult = await service.rpc("attach_ai_document_undo", {
        target_change_set_id: changeSetId,
        target_run_id: run.id,
        target_requester_id: run.requested_by,
        target_document_object_id: edit.documentObjectId,
        target_document_undo_update: bytesToPostgresBytea(
          edit.documentUndoPayload,
        ),
      });
      if (undoResult.error || undoResult.data !== true) {
        throw new AiRunConflictError(
          "The document undo record could not be saved.",
        );
      }
      options.onCheckpoint?.("finalize_undo_record");
      const finalizationResult = await service.rpc("finalize_ai_review_stage", {
        target_change_set_id: changeSetId,
        target_requester_id: run.requested_by,
        target_summary: toolArguments.summary,
        target_explanations: [
          {
            objectId: edit.documentObjectId,
            whatChanged: toolArguments.whatChanged,
            why: toolArguments.why,
          },
          ...toolArguments.objectExplanations,
        ] as Json,
        target_scope_kind: reviewScope.kind,
        target_scope_object_ids: reviewScope.objectIds,
        target_visual_feedback_metadata: {
          projectionVersion: projection.version,
          feedbackStatus: "semantic_document_validation",
          captureCount: 0,
        },
      });
      if (finalizationResult.error || !finalizationResult.data?.[0]) {
        throw new AiRunConflictError(
          finalizationResult.error?.message ??
            "The document edit contract could not be finalized.",
        );
      }
      await options.beforeComplete?.();
      options.signal?.throwIfAborted();
      const activationResult = await service.rpc("activate_ai_review_stage", {
        target_change_set_id: changeSetId,
        target_requester_id: run.requested_by,
        target_update_data: bytesToPostgresBytea(edit.tentativeUpdate),
        target_expected_sequence: compacted.lastSequence,
      });
      if (activationResult.error || !activationResult.data?.[0]) {
        throw new AiRunConflictError(
          activationResult.error?.message ??
            "The document edit could not be applied.",
        );
      }
      await broadcastAiCanvasUpdate({
        canvasId: run.canvas_id,
        sequence: activationResult.data[0].sequence,
        update: edit.tentativeUpdate,
      });
      if (voiceTask.data) {
        Y.applyUpdate(compacted.document, edit.tentativeUpdate);
        compacted.lastSequence = activationResult.data[0].sequence;
        sourceObjects.splice(
          0,
          sourceObjects.length,
          ...listCanvasObjectsV2(compacted.document),
        );
      }
      reviewStageToolResults.push({
        callKey: toolCall.callKey,
        changeSetId,
        objectChangeCount: toolResult.data[0].object_change_count,
        commandTypes: toolArguments.operations.map(
          (operation) => `document.${operation.kind}`,
        ),
        affectedObjectIds: edit.affectedObjectIds,
        activationSequence: activationResult.data[0].sequence,
        created: toolResult.data[0].created,
      });
      replySections.push(
        "The document change is applied as one edit. You can undo it or reply with adjustments.",
      );
      continue;
    }
    if (
      validatedTool.toolName === "stage_canvas_changes" ||
      validatedTool.toolName === "stage_layout_changes" ||
      validatedTool.toolName === "stage_new_shapes" ||
      validatedTool.toolName === "stage_new_connectors" ||
      validatedTool.toolName === "stage_new_annotations" ||
      validatedTool.toolName === "create_conversation_document"
    ) {
      if (!voiceTask.data && reviewStageToolResults.length > 0) {
        throw new AiRunConflictError(
          "One AI run may create only one reviewable change set.",
        );
      }
      options.onCheckpoint?.("prepare_canvas_objects");
      const conversationDocument =
        validatedTool.toolName === "create_conversation_document"
          ? await buildConversationDocumentUpdate({
              document: compacted.document,
              canvasId: run.canvas_id,
              actorId: run.requested_by,
              runId: run.id,
              callKey: toolCall.callKey,
              arguments: validatedTool.arguments,
              conversation: options.voiceConversation,
            })
          : null;
      if (
        conversationDocument &&
        (!voiceTask.data || !options.voiceConversation)
      )
        throw new AiRunConflictError(
          "Document creation requires an active voice request.",
        );
      const toolArguments = conversationDocument
        ? {
            summary: `Created “${conversationDocument.title}”.`,
            commands: conversationDocument.reviewStage.commands,
            explanations: [
              {
                objectId: conversationDocument.objectId,
                whatChanged: `Created “${conversationDocument.title}”.`,
                why: "Requested during voice conversation.",
              },
            ],
          }
        : validatedTool.toolName === "stage_canvas_changes"
          ? reviewStageArgumentsSchema.parse(validatedTool.arguments)
          : validatedTool.toolName === "stage_layout_changes"
            ? reviewLayoutArgumentsSchema.parse(validatedTool.arguments)
            : validatedTool.toolName === "stage_new_shapes"
              ? reviewNewShapesArgumentsSchema.parse(validatedTool.arguments)
              : validatedTool.toolName === "stage_new_connectors"
                ? reviewNewConnectorsArgumentsSchema.parse(
                    validatedTool.arguments,
                  )
                : reviewNewAnnotationsArgumentsSchema.parse(
                    validatedTool.arguments,
                  );
      const newShapeStage =
        "shapes" in toolArguments
          ? await materializeReviewNewShapes({
              arguments: toolArguments,
              runId: run.id,
              callKey: toolCall.callKey,
              canvasId: run.canvas_id,
              actorId: run.requested_by,
            })
          : null;
      const newConnectorStage =
        "connectors" in toolArguments
          ? await materializeReviewNewConnectors({
              arguments: toolArguments,
              sourceObjects,
              runId: run.id,
              callKey: toolCall.callKey,
              canvasId: run.canvas_id,
              actorId: run.requested_by,
            })
          : null;
      const newAnnotationStage =
        "annotations" in toolArguments
          ? await materializeReviewNewAnnotations({
              arguments: toolArguments,
              runId: run.id,
              callKey: toolCall.callKey,
              canvasId: run.canvas_id,
              actorId: run.requested_by,
            })
          : null;
      const commands =
        "commands" in toolArguments
          ? toolArguments.commands
          : "layout" in toolArguments
            ? planDeterministicLayout({
                objects: sourceObjects,
                request: toolArguments.layout,
              })
            : (newShapeStage?.commands ??
              newConnectorStage?.commands ??
              newAnnotationStage!.commands);
      options.onCheckpoint?.("validate_canvas_commands");
      let reviewStage =
        conversationDocument?.reviewStage ??
        validateCanvasReviewStage({
          document: compacted.document,
          canvasId: run.canvas_id,
          actorId: run.requested_by,
          commands,
        });
      if (conversationDocument)
        reviewStage = {
          ...reviewStage,
          tentativeUpdate: conversationDocument.update,
        };
      assertReviewChangesWithinScope({
        scope: reviewScope,
        changes: reviewStage.objectChanges,
        parentIdsByObjectId: compositionParentIds,
      });
      const requestedExplanations =
        "shapes" in toolArguments
          ? newShapeStage!.explanations
          : "connectors" in toolArguments
            ? newConnectorStage!.explanations
            : "annotations" in toolArguments
              ? newAnnotationStage!.explanations
              : toolArguments.explanations;
      const affectedCompositionChildByParentId = new Map(
        reviewStage.affectedObjectIds.flatMap((objectId) => {
          const parentId = compositionParentIds.get(objectId);
          return parentId ? [[parentId, objectId] as const] : [];
        }),
      );
      const explanations =
        "layout" in toolArguments
          ? requestedExplanations.filter((explanation) =>
              reviewStage.affectedObjectIds.includes(explanation.objectId),
            )
          : requestedExplanations.map((explanation) => ({
              ...explanation,
              objectId: reviewStage.objectChanges.some(
                (change) => change.objectId === explanation.objectId,
              )
                ? explanation.objectId
                : (affectedCompositionChildByParentId.get(
                    explanation.objectId,
                  ) ?? explanation.objectId),
            }));
      options.onCheckpoint?.("validate_change_explanations");
      let explainedChanges = validateReviewExplanations({
        reviewStage,
        explanations,
      });
      const visualCheck = {
        beforeObjects: projectCanvasCompositions(sourceObjects),
        afterObjects: projectCanvasCompositions(reviewStage.visualObjects),
        targetObjectIds: reviewStage.affectedObjectIds,
      };
      // Requested relationships use canonical constraints, not visual redesign.
      const advisoryVisuals =
        !!voiceTask.data ||
        directOrganization ||
        toolCall.toolName === "organize_canvas";
      const visualIssues = advisoryVisuals
        ? deterministicVisualIssueKeys({
            objects: visualCheck.afterObjects,
            targetObjectIds: visualCheck.targetObjectIds,
          })
        : [];
      if (!advisoryVisuals) assertNoNewDeterministicVisualDefects(visualCheck);
      const allFocusObjects = [...sourceObjects, ...reviewStage.visualObjects];
      const allObjectIds = [
        ...new Set(allFocusObjects.map((object) => object.id)),
      ];
      let visualFeedbackMetadata: Record<string, string | number> = {
        projectionVersion: projection.version,
        rendererVersion: TARGETED_CAPTURE_RENDERER_VERSION,
        captureCount: 0,
        feedbackPassCount: 0,
        feedbackStatus: advisoryVisuals ? "advisory" : "unavailable",
        feedbackIssueCount: visualIssues.length,
      };
      try {
        if (advisoryVisuals)
          throw new Error("Requested action uses advisory visual checks.");
        const { renderTargetedCanvasCapture } =
          await import("@/ai/render-capture");
        const [beforeCapture, afterCapture, beforeOverview, afterOverview] =
          await Promise.all([
            renderTargetedCanvasCapture({
              objects: sourceObjects,
              focusObjects: allFocusObjects,
              targetObjectIds: reviewStage.affectedObjectIds,
              label: "before",
            }),
            renderTargetedCanvasCapture({
              objects: reviewStage.visualObjects,
              focusObjects: allFocusObjects,
              targetObjectIds: reviewStage.affectedObjectIds,
              label: "after",
            }),
            renderTargetedCanvasCapture({
              objects: sourceObjects,
              focusObjects: allFocusObjects,
              targetObjectIds: allObjectIds,
              label: "before",
            }),
            renderTargetedCanvasCapture({
              objects: reviewStage.visualObjects,
              focusObjects: allFocusObjects,
              targetObjectIds: allObjectIds,
              label: "after",
            }),
          ]);
        const visualReview = await reviewVisualChange?.({
          instruction,
          targetObjectIds: reviewStage.affectedObjectIds,
          beforeImageDataUrl: beforeCapture.dataUrl,
          afterImageDataUrl: afterCapture.dataUrl,
          beforeOverviewImageDataUrl: beforeOverview.dataUrl,
          afterOverviewImageDataUrl: afterOverview.dataUrl,
          proposedCommands: reviewStage.commands,
          proposedObjectStates: reviewStage.objectChanges.map(
            (change) => change.afterState,
          ),
          signal: options.signal,
        });
        if (visualReview?.status === "fail") {
          throw new AiVisualQualityError(
            "The targeted visual quality check found a blocking layout defect.",
          );
        }
        let captureCount = 4;
        let feedbackPassCount = visualReview ? 1 : 0;
        let finalVisualReview = visualReview;
        if (
          visualReview?.status === "refine" &&
          !visualReview.replacementCommands
        ) {
          throw new Error("Visual refinement commands were unavailable.");
        }
        if (
          visualReview?.status === "refine" &&
          visualReview.replacementCommands
        ) {
          const refinedStage = validateCanvasReviewRefinement({
            document: compacted.document,
            canvasId: run.canvas_id,
            actorId: run.requested_by,
            proposedCommands: commands,
            refinementCommands: visualReview.replacementCommands,
          });
          assertReviewChangesWithinScope({
            scope: reviewScope,
            changes: refinedStage.objectChanges,
            parentIdsByObjectId: compositionParentIds,
          });
          const originalIds = [...reviewStage.affectedObjectIds].sort();
          const refinedIds = [...refinedStage.affectedObjectIds].sort();
          if (JSON.stringify(originalIds) !== JSON.stringify(refinedIds)) {
            throw new Error(
              "Visual refinement must preserve the exact affected object set.",
            );
          }
          const refinedExplanations = validateReviewExplanations({
            reviewStage: refinedStage,
            explanations,
          });
          assertNoNewDeterministicVisualDefects({
            beforeObjects: projectCanvasCompositions(sourceObjects),
            afterObjects: projectCanvasCompositions(refinedStage.visualObjects),
            targetObjectIds: refinedStage.affectedObjectIds,
          });
          const [refinedAfterCapture, refinedAfterOverview] = await Promise.all(
            [
              renderTargetedCanvasCapture({
                objects: refinedStage.visualObjects,
                focusObjects: [...sourceObjects, ...refinedStage.visualObjects],
                targetObjectIds: refinedStage.affectedObjectIds,
                label: "after",
              }),
              renderTargetedCanvasCapture({
                objects: refinedStage.visualObjects,
                focusObjects: [...sourceObjects, ...refinedStage.visualObjects],
                targetObjectIds: allObjectIds,
                label: "after",
              }),
            ],
          );
          const confirmation = await reviewVisualChange?.({
            instruction,
            targetObjectIds: refinedStage.affectedObjectIds,
            beforeImageDataUrl: beforeCapture.dataUrl,
            afterImageDataUrl: refinedAfterCapture.dataUrl,
            beforeOverviewImageDataUrl: beforeOverview.dataUrl,
            afterOverviewImageDataUrl: refinedAfterOverview.dataUrl,
            proposedCommands: refinedStage.commands,
            proposedObjectStates: refinedStage.objectChanges.map(
              (change) => change.afterState,
            ),
            signal: options.signal,
          });
          captureCount = 6;
          feedbackPassCount = 2;
          if (!confirmation || confirmation.status !== "pass") {
            throw new AiVisualQualityError(
              "The bounded visual refinement did not resolve the layout defect.",
            );
          }
          reviewStage = refinedStage;
          explainedChanges = refinedExplanations;
          finalVisualReview = confirmation;
        }
        visualFeedbackMetadata = {
          projectionVersion: projection.version,
          rendererVersion: TARGETED_CAPTURE_RENDERER_VERSION,
          captureCount,
          feedbackPassCount,
          feedbackStatus: finalVisualReview?.status ?? "not_available",
          feedbackIssueCount: finalVisualReview?.issueCount ?? 0,
          captureWidth: Math.max(beforeCapture.width, afterCapture.width),
          captureHeight: Math.max(beforeCapture.height, afterCapture.height),
          contextObjectCount: new Set([
            ...beforeCapture.contextObjectIds,
            ...afterCapture.contextObjectIds,
          ]).size,
        };
      } catch (error) {
        if (
          error instanceof AiRunConflictError ||
          error instanceof AiVisualQualityError ||
          (error instanceof DOMException && error.name === "AbortError")
        ) {
          throw error;
        }
      }
      await options.beforeComplete?.();
      options.signal?.throwIfAborted();
      const toolResult = await createServiceClient().rpc(
        "stage_ai_canvas_changes",
        {
          target_run_id: run.id,
          target_requester_id: run.requested_by,
          target_call_key: toolCall.callKey,
          target_summary: toolArguments.summary,
          target_changes: JSON.parse(
            JSON.stringify(reviewStage.objectChanges),
          ) as Json,
          target_expected_sequence: compacted.lastSequence,
        },
      );
      if (toolResult.error || !toolResult.data?.[0]) {
        throw new AiRunConflictError(
          toolResult.error?.message ??
            "The review-stage changes could not be saved.",
        );
      }
      options.onCheckpoint?.("finalize_undo_record");
      if (reviewStage.organizationHistory) {
        const historyResult = await createServiceClient().rpc(
          "attach_ai_organization_undo",
          {
            target_change_set_id: toolResult.data[0].change_set_id,
            target_run_id: run.id,
            target_requester_id: run.requested_by,
            target_history: JSON.parse(
              JSON.stringify(reviewStage.organizationHistory),
            ) as Json,
          },
        );
        if (historyResult.error || historyResult.data !== true)
          throw new AiRunConflictError(
            "The organization undo record could not be saved.",
          );
      }
      const finalizationResult = await createServiceClient().rpc(
        "finalize_ai_review_stage",
        {
          target_change_set_id: toolResult.data[0].change_set_id,
          target_requester_id: run.requested_by,
          target_summary: toolArguments.summary,
          target_explanations: JSON.parse(
            JSON.stringify(
              explainedChanges.map(({ objectId, whatChanged, why }) => ({
                objectId,
                whatChanged,
                why,
              })),
            ),
          ) as Json,
          target_scope_kind: reviewScope.kind,
          target_scope_object_ids: reviewScope.objectIds,
          target_visual_feedback_metadata: conversationDocument
            ? {
                ...visualFeedbackMetadata,
                documentCreationContentHash: conversationDocument.contentHash,
                documentCreationObjectId: conversationDocument.objectId,
              }
            : visualFeedbackMetadata,
        },
      );
      if (finalizationResult.error || !finalizationResult.data?.[0]) {
        throw new AiRunConflictError(
          finalizationResult.error?.message ??
            "The review-stage contract could not be finalized.",
        );
      }
      await options.beforeComplete?.();
      options.signal?.throwIfAborted();
      const activationResult = await createServiceClient().rpc(
        "activate_ai_review_stage",
        {
          target_change_set_id: toolResult.data[0].change_set_id,
          target_requester_id: run.requested_by,
          target_update_data: bytesToPostgresBytea(reviewStage.tentativeUpdate),
          target_expected_sequence: compacted.lastSequence,
        },
      );
      if (activationResult.error || !activationResult.data?.[0]) {
        throw new AiRunConflictError(
          activationResult.error?.message ??
            "The review changes could not be activated tentatively.",
        );
      }
      await broadcastAiCanvasUpdate({
        canvasId: run.canvas_id,
        sequence: activationResult.data[0].sequence,
        update: reviewStage.tentativeUpdate,
      });
      if (voiceTask.data) {
        Y.applyUpdate(compacted.document, reviewStage.tentativeUpdate);
        compacted.lastSequence = activationResult.data[0].sequence;
        sourceObjects.splice(
          0,
          sourceObjects.length,
          ...listCanvasObjectsV2(compacted.document),
        );
      }
      reviewStageToolResults.push({
        callKey: toolCall.callKey,
        changeSetId: toolResult.data[0].change_set_id,
        objectChangeCount: toolResult.data[0].object_change_count,
        commandTypes: reviewStage.commandTypes,
        affectedObjectIds: reviewStage.affectedObjectIds,
        activationSequence: activationResult.data[0].sequence,
        created: toolResult.data[0].created,
      });
      replySections.push(
        "The change is on the canvas. You can undo it or reply with adjustments.",
      );
      continue;
    }
    if (validatedTool.toolName !== "create_contextual_comment") {
      throw new AiRunConflictError(
        "This AI tool is not executable in the current slice.",
      );
    }
    const toolArguments = contextualCommentArgumentsSchema.parse(
      validatedTool.arguments,
    );
    if (toolArguments.targetObjectIds.some((id) => !objectIds.has(id))) {
      throw new AiRunConflictError(
        "The AI contextual comment referenced an unavailable object.",
      );
    }
    await options.beforeComplete?.();
    throwIfAiRunAborted(options.signal);
    const toolResult = await createServiceClient().rpc(
      "execute_ai_contextual_comment",
      {
        target_run_id: run.id,
        target_requester_id: run.requested_by,
        target_call_key: toolCall.callKey,
        target_body: toolArguments.body,
        target_object_ids: toolArguments.targetObjectIds,
        target_expected_sequence: compacted.lastSequence,
      },
    );
    if (toolResult.error || !toolResult.data?.[0]) {
      throw new AiRunConflictError(
        toolResult.error?.message ??
          "The contextual comment could not be saved.",
      );
    }
    contextualToolResults.push({
      callKey: toolCall.callKey,
      commentId: toolResult.data[0].comment_id,
      created: toolResult.data[0].created,
      targetObjectIds: toolArguments.targetObjectIds,
    });
  }
  await options.beforeComplete?.();
  throwIfAiRunAborted(options.signal);
  // The gateway writes its reply before tools run. For a voice request that only
  // created documents, report the applied objects instead of relaying a stale
  // future-tense plan after the documents are already on the canvas.
  if (voiceTask.data && reviewStageToolResults.length > 0) {
    const createdDocuments = reviewStageToolResults.map((result) => {
      if (
        result.commandTypes.some((type) => type !== "object.create") ||
        result.affectedObjectIds.length === 0
      )
        return null;
      const documents = result.affectedObjectIds.map((id) =>
        sourceObjects.find((object) => object.id === id),
      );
      return documents.every((object) => object?.type === "document")
        ? documents.map((object) => object!.title)
        : null;
    });
    if (createdDocuments.every((titles) => titles !== null)) {
      const titles = createdDocuments.flatMap((value) => value ?? []);
      replySections[0] =
        titles.length === 1
          ? `Created the document “${titles[0]}” on the canvas.`
          : `Created these documents on the canvas: ${titles.map((title) => `“${title}”`).join(", ")}.`;
    }
  }
  options.onCheckpoint?.("save_verified_reply");
  const completionResult = await supabase.rpc("complete_ai_run", {
    target_run_id: run.id,
    target_body: replySections.join("\n\n"),
    target_provider_request_id: gatewayResult.requestId,
    target_model: gatewayResult.telemetry?.model ?? "deterministic-fake",
    target_input_tokens: gatewayResult.telemetry?.inputTokens ?? 0,
    target_output_tokens: gatewayResult.telemetry?.outputTokens ?? 0,
    target_latency_ms: gatewayResult.telemetry?.latencyMs ?? 0,
    target_projection_metadata: {
      ...(voiceTask.data ? { voiceSessionId: voiceTask.data.session_id } : {}),
      version: projection.version,
      objectCount: projection.objects.length,
      commentThreadCount: projection.commentThreads.length,
      serializedBytes: projection.serializedBytes,
      lastSequence: compacted.lastSequence,
      evidence: groundedEvidence,
      inspectionTools: ["inspect_canvas_objects", "inspect_comment_threads"],
      allowedTools: allowedToolNames,
      providerTelemetry: gatewayResult.telemetry ?? null,
      providerAttemptCount,
      contextualTools: contextualToolResults,
      proposalTools: proposalToolResults,
      reviewStageTools: reviewStageToolResults,
      trustedExecutionTools: trustedExecutionResults,
      storyTools: storyToolResults,
      navigationTools,
      endSession,
      objectDetailPageSize: objectInspection.items.length,
      objectDetailNextCursor: objectInspection.nextCursor,
      threadDetailPageSize: threadInspection.items.length,
      threadDetailNextCursor: threadInspection.nextCursor,
    },
  });
  if (completionResult.error || !completionResult.data?.[0]) {
    throw new AiRunConflictError(
      completionResult.error?.message ?? "AI reply could not be saved.",
    );
  }
  // Follow verified execution order, including a named selection after an edit.
  let conversationalTargetIds: string[] = [];
  let navigationIndex = 0;
  for (const call of toolCalls) {
    const effect =
      reviewStageToolResults.find((r) => r.callKey === call.callKey) ??
      trustedExecutionResults.find((r) => r.callKey === call.callKey);
    const navigation =
      call.toolName === "navigate_canvas"
        ? navigationTools[navigationIndex++]
        : undefined;
    const targets = effect?.affectedObjectIds ?? navigation?.objectIds;
    if (targets?.length) conversationalTargetIds = targets;
  }
  return {
    runId: completionResult.data[0].run_id,
    replyId: completionResult.data[0].reply_id,
    status: completionResult.data[0].status,
    changeSetId: reviewStageToolResults.at(-1)?.changeSetId ?? null,
    storyChanged: storyToolResults.length > 0,
    clarificationQuestion,
    conversationalTargetIds,
    visibleActionOnly: visibleVoiceSuccess({
      voice: !!voiceTask.data,
      spokenConfirmationRequired: gatewayResult.spokenConfirmationRequired,
      clarification: !!clarificationQuestion,
      ending: endSession,
      toolNames: toolCalls.map((call) => call.toolName),
      navigationActions: navigationTools.map((navigation) => navigation.action),
      appliedStyleCommandTypes: reviewStageToolResults.map(
        (result) => result.commandTypes,
      ),
      trustedEditor: currentAuthority === "trusted_editor",
      successfulUndo: successfulVoiceUndo && !incompleteVoiceUndo,
    }),
    endSession,
    reportBeforeEnding:
      endSession &&
      toolCalls.some(
        (call) =>
          !["end_voice_session", "remember_voice_name"].includes(call.toolName),
      ),
  };
}

export async function cancelAiRun(input: unknown) {
  const { runId, canvasId } = runRequestSchema.parse(input);
  const user = await getAuthenticatedUser();
  if (!user) throw new AiRunAccessError("Authentication required.");
  const supabase = await createClient();
  const runResult = await supabase
    .from("ai_runs")
    .select("canvas_id,requested_by")
    .eq("id", runId)
    .maybeSingle();
  if (
    runResult.error ||
    !runResult.data ||
    runResult.data.canvas_id !== canvasId ||
    runResult.data.requested_by !== user.id
  ) {
    throw new AiRunAccessError("AI run is not accessible.");
  }
  const result = await supabase.rpc("cancel_ai_run", {
    target_run_id: runId,
  });
  if (result.error || !result.data?.[0]) {
    throw new AiRunConflictError(
      result.error?.message ?? "AI run could not be cancelled.",
    );
  }
  return result.data[0];
}

export async function retryAiRun(input: unknown) {
  const { runId, canvasId } = runRequestSchema.parse(input);
  const user = await getAuthenticatedUser();
  if (!user) throw new AiRunAccessError("Authentication required.");
  const supabase = await createClient();
  const sourceResult = await supabase
    .from("ai_runs")
    .select("canvas_id,requested_by,status,updated_at")
    .eq("id", runId)
    .maybeSingle();
  if (
    sourceResult.error ||
    !sourceResult.data ||
    sourceResult.data.canvas_id !== canvasId ||
    sourceResult.data.requested_by !== user.id
  ) {
    throw new AiRunAccessError("AI run is not accessible.");
  }
  const active = [
    "queued",
    "projecting",
    "thinking",
    "tool_pending",
    "applying",
  ].includes(sourceResult.data.status);
  if (active) {
    if (
      Date.parse(sourceResult.data.updated_at) >
      Date.now() - AI_RUN_STALE_AFTER_MS
    ) {
      throw new AiRunConflictError("The AI run is still in progress.");
    }
    const expired = await supabase.rpc("fail_ai_run", {
      target_run_id: runId,
      target_error_code: "provider_timeout",
    });
    if (expired.error) {
      throw new AiRunConflictError(expired.error.message);
    }
  }
  const result = await supabase.rpc("retry_ai_run", {
    target_run_id: runId,
    target_idempotency_key: crypto.randomUUID(),
  });
  if (result.error || !result.data?.[0]) {
    throw new AiRunConflictError(
      result.error?.message ?? "AI run could not be retried.",
    );
  }
  return result.data[0];
}

export async function failAiRun(runId: string, errorCode: string) {
  const supabase = await createClient();
  const result = await supabase.rpc("fail_ai_run", {
    target_run_id: runId,
    target_error_code: errorCode,
  });
  if (result.error) throw new AiRunConflictError(result.error.message);
  return result.data?.[0];
}

export class AiRunAccessError extends Error {}
export class AiRunConflictError extends Error {}
export class AiRunLimitError extends AiRunConflictError {}
