import "server-only";
import {
  freshParticipantFragmentIndexes,
  freshParticipantUtterances,
} from "@/voice/live-delegation-contract";
import { choice, noul } from "./decision-contract";
import type {
  PrimaryAiGateway,
  PrimaryAiGatewayResult,
} from "./primary-ai-gateway";
import { DecisionsAdapter, type DecisionAnswer } from "./decisions-adapter";
import {
  parseDecisionsEnvironment,
  DECISIONS_THRESHOLD_VERSION,
  DECISIONS_PERFORMANCE_THRESHOLD_VERSION,
} from "./decisions-config";
import { canvasColorPairs } from "@/components/canvas/canvas-colors";
import { AI_TOOL_REGISTRY, type AiToolName } from "./tool-registry";

export type DecisionsRoutingReason =
  | "organization_disabled_or_selection_invalid"
  | "transcript_source_or_destination_uncertain"
  | "action_uncertain_or_unsupported"
  | "admission_rejected"
  | "data_unapproved"
  | "deadline"
  | "direct_action"
  | "direct_clarification"
  | "disabled"
  | "invalid_arguments"
  | "invalid_color_or_shape"
  | "invalid_decision"
  | "invalid_target_set"
  | "layout_value_uncertain"
  | "navigation_disabled_or_target_unresolved"
  | "no_capability_enabled"
  | "not_a_document"
  | "projection_bound"
  | "provider_unavailable"
  | "request_bound"
  | "request_not_atomic_or_supported"
  | "styling_disabled_or_target_unresolved"
  | "tool_not_allowed"
  | "transcript_disabled"
  | "undo_disabled";
type Input = Parameters<PrimaryAiGateway["request"]>[0];
type Flags = ReturnType<typeof parseDecisionsEnvironment>;
type RoutingScores = {
  eligibilityProbability?: number;
  eligibilityThreshold: number;
  thresholdVersion: string;
  selectedCount?: number;
  previousTargetCount?: number;
  referenceConfidence?: number;
  referenceProbability?: number;
  targetConfidence?: number;
  targetProbability?: number;
};
function choiceScores(answer: DecisionAnswer | undefined) {
  return answer?.type === "choice"
    ? {
        confidence: answer.confidence,
        probability: answer.probabilities[answer.choice],
      }
    : {};
}
function confident(answer: DecisionAnswer | undefined) {
  return answer?.type === "choice" &&
    answer.confidence >= 0.95 &&
    answer.probabilities[answer.choice] >= 0.95
    ? answer.choice
    : null;
}
/** Only constructs existing tool arguments; the canonical executor still owns every effect. */
export class DecisionsPrimaryGateway implements PrimaryAiGateway {
  private shadowWork?: Promise<void>;
  async drainShadow() {
    await this.shadowWork;
  }
  readonly reviewVisualChange: PrimaryAiGateway["reviewVisualChange"];
  constructor(
    private fallback: PrimaryAiGateway,
    private adapter: DecisionsAdapter,
    private flags: Flags,
    private shadow?: (outcome: "eligible" | "fallback" | "unavailable") => void,
    private voiceContext?: string,
    private diagnostic?: (event: {
      reason: DecisionsRoutingReason;
      mode: "shadow" | "active";
      durationMs: number;
      eligibilityProbability?: number;
      eligibilityThreshold?: number;
      thresholdVersion?: string;
      selectedCount?: number;
      previousTargetCount?: number;
      referenceConfidence?: number;
      referenceProbability?: number;
      targetConfidence?: number;
      targetProbability?: number;
    }) => void,
  ) {
    this.reviewVisualChange = fallback.reviewVisualChange?.bind(fallback);
  }
  private report(
    reason: DecisionsRoutingReason,
    started = performance.now(),
    eligibility?: RoutingScores,
  ) {
    this.diagnostic?.({
      reason,
      ...eligibility,
      mode: this.flags.THINKING_CANVAS_DECISIONS_SHADOW ? "shadow" : "active",
      durationMs: Math.round(performance.now() - started),
    });
  }
  private reject(
    reason: DecisionsRoutingReason,
    started: number,
    eligibility?: RoutingScores,
  ): null {
    this.report(reason, started, eligibility);
    return null;
  }
  async request(input: Input): Promise<PrimaryAiGatewayResult> {
    const started = performance.now();
    if (!this.flags.THINKING_CANVAS_DECISIONS_ENABLED) {
      this.report("disabled");
      return this.fallback.request(input);
    }
    if (!this.flags.THINKING_CANVAS_DECISIONS_DATA_APPROVED) {
      this.report("data_unapproved");
      return this.fallback.request(input);
    }
    if (
      !this.flags.THINKING_CANVAS_DECISIONS_SHADOW &&
      !Object.entries(this.flags).some(
        ([key, value]) =>
          value === true &&
          /NAVIGATION|STYLING|ORGANIZATION|UNDO|TRANSCRIPT|CLARIFICATION/.test(
            key,
          ),
      )
    ) {
      this.report("no_capability_enabled");
      return this.fallback.request(input);
    }
    if (this.flags.THINKING_CANVAS_DECISIONS_SHADOW) {
      this.shadowWork = this.bounded(input)
        .then((result) => {
          this.shadow?.(result ? "eligible" : "fallback");
        })
        .catch((error: unknown) => {
          this.report(this.unavailableReason(error), started);
          this.shadow?.("unavailable");
        });
      return this.fallback.request(input);
    }
    let result: PrimaryAiGatewayResult | null = null;
    try {
      result = await this.bounded(input);
    } catch (error) {
      input.signal?.throwIfAborted();
      this.report(this.unavailableReason(error), started);
      this.shadow?.("unavailable");
    }
    return result ?? this.fallback.request(input);
  }
  private unavailableReason(error: unknown): DecisionsRoutingReason {
    const name = error instanceof Error ? error.name : "";
    return name === "DecisionsAdmissionError"
      ? "admission_rejected"
      : name === "DecisionsBoundError"
        ? "request_bound"
        : name === "TimeoutError"
          ? "deadline"
          : name === "ZodError" || name === "DecisionsInvalidDecisionError"
            ? "invalid_decision"
            : "provider_unavailable";
  }
  private async bounded(input: Input): Promise<PrimaryAiGatewayResult | null> {
    const started = performance.now();
    // Never omit candidates to fit a shortlist. Large inputs retain original-wording fallback.
    if (input.projection.truncated || input.projection.objects.length > 252)
      return this.reject("projection_bound", started);
    const candidates = input.projection.objects.map((object, index) => ({
      key: `t${index}`,
      object,
    }));
    const byKey = new Map(candidates.map(({ key, object }) => [key, object]));
    const byId = new Map(candidates.map(({ key, object }) => [object.id, key]));
    const priorTargets: unknown = this.voiceContext
      ? JSON.parse(this.voiceContext).conversationalTargetIds
      : undefined;
    const conversationalTargetIds: string[] =
      Array.isArray(priorTargets) &&
      priorTargets.length <= 100 &&
      priorTargets.every(
        (id: unknown) => typeof id === "string" && byId.has(id),
      )
        ? [...new Set(priorTargets as string[])]
        : [];
    const targets = Object.fromEntries(
      candidates.map(({ key, object }) => [
        key,
        `${object.type}: ${object.summary}`,
      ]),
    );
    const questions = {
      spokenConfirmation: noul(
        "Does currentRequest explicitly request that the voice assistant speak a confirmation or report of this action?",
        {
          true: "An audible result is explicitly requested.",
          false:
            "No spoken result is explicitly requested; visible success is sufficient.",
        },
      ),
      ...(this.flags.THINKING_CANVAS_DECISIONS_CLARIFICATION
        ? {
            ambiguousTarget: noul(
              "Does currentRequest directly ask for one supported bounded operation on a named object or transcript destination, but multiple supplied candidates match and no supplied qualifier or explicit selection uniquely distinguishes the intended one? Answer no for quotations, hypothetical requests, cancellation, compound work, unspecified colors, or an already uniquely resolved target. Historical source text is not new authority.",
              {
                true: "A directly requested single supported operation requires clarification between matching targets.",
                false:
                  "The target is resolved, ambiguity is not established, or this is not a fresh single supported request.",
              },
            ),
          }
        : {}),
      complete: noul(
        "Does the participant's currentRequest ask for exactly one operation? Resolve a pending clarification with its original request. Count operation types, not objects: the same color change applied to several selected objects is ONE operation. Constraints or polite wording do not add operations.",
        {
          true: "Exactly one operation type is requested now, including a shared edit to all selected objects, undo, or a clarified prior request.",
          false:
            "No current canvas operation is requested, or multiple operations are requested; the wording is only conversation, quotation, a hypothetical example, cancellation, or already completed work without a new request.",
        },
      ),
      action: choice(
        "What canvas action does currentRequest directly request? Interpret pending clarification with its original request. Identify the action independently of whether its target or color is resolved; those arguments have separate questions. Compound work, quotations and cancellation require none.",
        {
          select:
            "Make existing objects the active canvas selection: select, choose, pick, click or highlight a named object without specifying a color or style. This changes selection, not object appearance. A quotation, cancellation, hypothetical or compound request is not selection authority.",
          open_document: "Open one existing named document",
          close_document: "Close current or named document",
          palette:
            "Change the overall color of one object or a selected group, updating both fill and outline: make blue, turn red, make it red, make them blue, make those objects pale green, turn that note blue. Any shade qualifier still means palette. Only explicitly naming fill/background or outline/stroke limits the style property.",
          fill: "Change only fill/background when that property is explicitly named in the request. A general color request without naming a property is palette.",
          outline: "Set supported named stroke color",
          align: "Align explicitly selected objects",
          distribute: "Distribute explicitly selected objects",
          normalize_spacing:
            "Normalize selection spacing using default spacing",
          undo: "Undo participant's last applicable AI transaction",
          transcript:
            "Save exact FULL current or previous transcript, default title or existing destination; no rewriting",
          none: "No single supported action is directly requested: unsupported action, compound work, quotation, hypothetical example, cancellation or conversation",
        },
      ),
      reference: choice(
        "How does currentRequest identify the objects to act on? Resolve pending clarification with the original request. Any explicit object name or distinguishing description takes precedence over pronouns and selection; choose candidate. Otherwise determine the reference source from verifiedSelection and verifiedPreviousTarget. Do not infer a target from unrelated candidates. A direct color edit with no named target or pronoun, such as Make blue or Turn red, refers to verifiedSelection ONLY when count is exactly 1. With zero or multiple selected objects that shorthand requires none. Quotations, cancellation and unsupported references require none.",
        {
          candidate:
            "Explicitly named or described object, or a pending named-target clarification. Resolve its identity using the separate target question. Also use this for closing the current document.",
          selection:
            "The request refers to the entire current verifiedSelection. A direct color-change imperative omitting its target (Make blue, Turn red) refers here ONLY for count exactly 1. Singular it/that/that note requires count exactly 1. Plural them/those objects/the selected objects refers to ALL selected objects and requires count at least 1. For count 1 both singular and plural refer to this same selection. An explicit different object name always requires candidate instead. A singular pronoun with count greater than 1 requires none, never selection.",
          previous_object:
            "Singular it, that, or that note when verifiedSelection is EMPTY and verifiedPreviousTarget contains exactly ONE object.",
          none: "No resolved object reference: an unqualified color command with zero or multiple selected objects, a singular pronoun with multiple or zero available referents, plural with empty selection, or a quoted/cancelled request. Undo does not need an object reference.",
        },
      ),
      target: choice(
        !input.invocation.selectedPathIds.length
          ? "Which candidate does currentRequest address for select/open/style/layout? First use any explicitly named target or pending clarification. Otherwise, an unambiguous it or that note refers to the one candidate key in currentRequest.conversationalTarget. That field is only a pronoun referent: ignore it completely for a newly named target. A singular pronoun with zero or several referents requires none. Them or those objects requires none when nothing is selected. Duplicate names without distinguishing evidence require none. Never pick a subset of multiple named targets."
          : "Which candidate does currentRequest address for select/open/style/layout? First use any explicitly named target or pending clarification. Otherwise, it or that note refers to the one key in pronounTarget. That field is only a pronoun referent: ignore it completely for a newly named target. A singular pronoun with zero or several referents requires none. Them or those objects refers to ALL objects in the nonempty orderedSelection; choose selection. Never choose a single object for that plural reference. With no selection, them requires none. Explicit ordered selection may use selection. Duplicate names without distinguishing evidence require none. Never pick a subset of multiple named targets.",
        {
          ...targets,
          selection:
            "ALL supplied orderedSelection objects, requested as them, those objects or selected objects. For singular it and exactly one selected object, choose that object candidate key instead of selection.",
          current_document:
            "The participant explicitly asks to close the currently open document",
          none: "No uniquely resolved target",
        },
      ),
      color: choice(
        "Which named palette color does currentRequest ask to apply? Match the requested shade: a plain color name refers to the plain shade; a light shade needs an explicit light or pale qualifier. Arbitrary values, conflicting colors or no requested color require none.",
        {
          ...Object.fromEntries(
            canvasColorPairs.map((color) => [
              color.name,
              {
                shade: color.name,
                qualifier: color.name.startsWith("Light ")
                  ? "Explicitly light or pale"
                  : "Plain color, without a light or pale qualifier",
              },
            ]),
          ),
          none: "No exact supported palette value",
        },
      ),
      alignment: choice(
        "If currentRequest aligns the selection, which edge/center?",
        {
          left: "Left edges",
          center: "Horizontal centers",
          right: "Right edges",
          top: "Top edges",
          middle: "Vertical centers",
          bottom: "Bottom edges",
          none: "Unspecified or ambiguous",
        },
      ),
      axis: choice(
        "If currentRequest distributes or normalizes spacing, which axis?",
        {
          horizontal: "Horizontal",
          vertical: "Vertical",
          none: "Unspecified or ambiguous",
        },
      ),
      source: choice(
        "If currentRequest saves an exact transcript, which complete conversation source is explicitly requested?",
        {
          current: "Current conversation",
          previous: "Explicitly previous conversation",
          none: "Ambiguous, summary/brief, unavailable, or not requested",
        },
      ),
      destination: choice(
        "If currentRequest saves an exact transcript, which existing document destination is explicitly requested? Use new only when a new document without a specified custom title is requested. Custom title/unclear destination requires none.",
        {
          ...Object.fromEntries(
            candidates
              .filter(({ object }) => object.type === "document")
              .map(({ key, object }) => [key, object.summary]),
          ),
          new: "New ordinary document with safe default title",
          none: "Ambiguous or unsupported destination/title",
        },
      ),
    };
    let originalRequest: unknown = input.invocation.instruction;
    let currentRequest: unknown = input.invocation.instruction;
    if (this.voiceContext) {
      const context = JSON.parse(this.voiceContext);
      const participantTurns = freshParticipantUtterances(context);
      currentRequest = {
        participantTurns,
        pendingClarification: context.pendingClarification ?? null,
        observedRequestContext: context.currentObservedContext ?? null,
        ...(!input.invocation.selectedPathIds.length
          ? {
              conversationalTarget: conversationalTargetIds.map((id) =>
                byId.get(id)!,
              ),
            }
          : {}),
      };
      originalRequest = {
        ...context,
        freshParticipantFragmentIndexes:
          freshParticipantFragmentIndexes(context),
        sessionTranscript: context.sessionTranscript
          ? {
              sessionId: context.sessionTranscript.sessionId,
              gaps: context.sessionTranscript.gaps,
              available: true,
            }
          : null,
        previousSessionTranscript: context.previousSessionTranscript
          ? {
              sessionId: context.previousSessionTranscript.sessionId,
              gaps: context.previousSessionTranscript.gaps,
              available: true,
            }
          : null,
      };
    }
    const decisionStarted = performance.now();
    const decision = await this.adapter.decide({
      state: {
        currentRequest: JSON.parse(JSON.stringify(currentRequest)),
        pronounTarget: (input.invocation.selectedPathIds.length
          ? input.invocation.selectedPathIds
          : conversationalTargetIds
        ).map((id) => byId.get(id) ?? id),
        verifiedSelection: {
          count: input.invocation.selectedPathIds.length,
          keys: input.invocation.selectedPathIds.map(
            (id) => byId.get(id) ?? id,
          ),
        },
        verifiedPreviousTarget: {
          count: conversationalTargetIds.length,
          keys: conversationalTargetIds.map((id) => byId.get(id)!),
        },
        originalRequest: JSON.parse(JSON.stringify(originalRequest)),
        orderedSelection: input.invocation.selectedPathIds.map(
          (id) => byId.get(id) ?? id,
        ),
        candidates: candidates.map(({ key, object }) => ({
          key,
          type: object.type,
          summary: object.summary,
          ...(object.groupId
            ? { group: byId.get(object.groupId) ?? object.groupId }
            : {}),
          ...(object.relationshipIds.length
            ? {
                relationships: object.relationshipIds.map(
                  (id) => byId.get(id) ?? id,
                ),
              }
            : {}),
        })),
      },
      questions,
      dataClass: "participant",
      participantDataApproved:
        this.flags.THINKING_CANVAS_DECISIONS_DATA_APPROVED,
      signal: input.signal,
    });
    const telemetry = {
      model: decision.model,
      inputTokens: decision.usage.input_tokens,
      outputTokens: decision.usage.output_tokens,
      latencyMs: Math.round(performance.now() - decisionStarted),
    };
    const labels = input.projection.objects.map((object) =>
      object.summary.trim().toLowerCase(),
    );
    const knownDuplicates = new Set(labels).size < labels.length;
    if (
      this.flags.THINKING_CANVAS_DECISIONS_CLARIFICATION &&
      knownDuplicates &&
      decision.answers.ambiguousTarget?.type === "noul" &&
      decision.answers.ambiguousTarget.noul >= 0.95 &&
      input.allowedToolNames.includes("ask_voice_clarification")
    ) {
      input.signal?.throwIfAborted();
      const question = "Which of the matching objects do you mean?";
      this.report("direct_clarification", started);
      return {
        status: "completed",
        telemetry,
        requestId: input.invocation.idempotencyKey,
        reply: { body: question, evidence: [], contextualTargetObjectIds: [] },
        toolCalls: [
          {
            callKey: "decisions-clarify-1",
            toolName: "ask_voice_clarification",
            arguments: { question },
          },
        ],
      };
    }
    const action = confident(decision.answers.action);
    const performanceTrial =
      this.flags.THINKING_CANVAS_DECISIONS_PERFORMANCE_TRIAL &&
      process.env.APP_ENV === "preview" &&
      ["select", "palette", "fill", "outline", "undo"].includes(action ?? "");
    const referenceScores = choiceScores(decision.answers.reference);
    const targetScores = choiceScores(decision.answers.target);
    const eligibility: RoutingScores = {
      selectedCount: input.invocation.selectedPathIds.length,
      previousTargetCount: conversationalTargetIds.length,
      referenceConfidence: referenceScores.confidence,
      referenceProbability: referenceScores.probability,
      targetConfidence: targetScores.confidence,
      targetProbability: targetScores.probability,
      eligibilityProbability:
        decision.answers.complete?.type === "noul"
          ? decision.answers.complete.noul
          : undefined,
      eligibilityThreshold: performanceTrial ? 0.9 : 0.95,
      thresholdVersion: performanceTrial
        ? DECISIONS_PERFORMANCE_THRESHOLD_VERSION
        : DECISIONS_THRESHOLD_VERSION,
    };
    if (
      decision.answers.complete?.type !== "noul" ||
      decision.answers.complete.noul < (performanceTrial ? 0.9 : 0.95)
    )
      return this.reject(
        "request_not_atomic_or_supported",
        started,
        eligibility,
      );
    const target = confident(decision.answers.target);
    const reference = confident(decision.answers.reference);
    const selected = input.invocation.selectedPathIds;
    const objectIds =
      reference === "selection" && selected.length > 0
        ? selected
        : reference === "previous_object" &&
            selected.length === 0 &&
            conversationalTargetIds.length === 1
          ? conversationalTargetIds
          : reference === "candidate"
            ? target === "selection"
              ? selected
              : target && byKey.has(target)
                ? [byKey.get(target)!.id]
                : []
            : [];
    if (
      objectIds.length > 100 ||
      objectIds.some(
        (id) => !input.projection.objects.some((object) => object.id === id),
      )
    )
      return this.reject("invalid_target_set", started);
    let toolName: AiToolName;
    let args: Record<string, unknown>;
    let body: string;
    if (
      action === "select" ||
      action === "open_document" ||
      action === "close_document"
    ) {
      if (
        !this.flags.THINKING_CANVAS_DECISIONS_NAVIGATION ||
        (action !== "close_document" && !objectIds.length) ||
        (action === "close_document" &&
          !objectIds.length &&
          target !== "current_document")
      )
        return this.reject("navigation_disabled_or_target_unresolved", started);
      if (
        action === "open_document" &&
        (objectIds.length !== 1 ||
          !input.projection.objects.some(
            (object) =>
              object.id === objectIds[0] && object.type === "document",
          ))
      )
        return this.reject("not_a_document", started);
      toolName = "navigate_canvas";
      args = { action, objectIds };
      body = "Canvas navigation requested.";
    } else if (
      action === "palette" ||
      action === "fill" ||
      action === "outline"
    ) {
      if (!this.flags.THINKING_CANVAS_DECISIONS_STYLING || !objectIds.length)
        return this.reject(
          "styling_disabled_or_target_unresolved",
          started,
          eligibility,
        );
      const color = canvasColorPairs.find(
        (color) => color.name === confident(decision.answers.color),
      );
      if (
        !color ||
        objectIds.some(
          (id) =>
            !input.projection.objects.some(
              (object) => object.id === id && object.type === "shape",
            ),
        )
      )
        return this.reject("invalid_color_or_shape", started, eligibility);
      toolName = "stage_canvas_changes";
      body =
        action === "palette"
          ? `Applied the ${color.name} palette swatch to fill and outline.`
          : `Set ${action} to ${color.name}.`;
      args = {
        summary: body,
        commands: objectIds.map((objectId) => ({
          type: "object.style",
          payload: {
            objectId,
            style:
              action === "palette"
                ? { fill: color.fill, outline: color.outline }
                : { [action]: action === "fill" ? color.fill : color.outline },
          },
        })),
        explanations: objectIds.map((objectId) => ({
          objectId,
          whatChanged: body,
          why: "The participant requested this palette color.",
        })),
      };
    } else if (
      action === "align" ||
      action === "distribute" ||
      action === "normalize_spacing"
    ) {
      if (
        !this.flags.THINKING_CANVAS_DECISIONS_ORGANIZATION ||
        target !== "selection" ||
        objectIds.length < (action === "distribute" ? 3 : 2)
      )
        return this.reject(
          "organization_disabled_or_selection_invalid",
          started,
        );
      const value = confident(
        action === "align" ? decision.answers.alignment : decision.answers.axis,
      );
      if (!value || value === "none")
        return this.reject("layout_value_uncertain", started);
      toolName = "stage_layout_changes";
      body = "Applied the requested deterministic layout.";
      args = {
        summary: body,
        layout: {
          operation: action,
          objectIds,
          [action === "align" ? "alignment" : "axis"]: value,
        },
        explanations: objectIds.map((objectId) => ({
          objectId,
          whatChanged: body,
          why: "The participant requested this layout.",
        })),
      };
    } else if (action === "undo") {
      if (!this.flags.THINKING_CANVAS_DECISIONS_UNDO)
        return this.reject("undo_disabled", started);
      toolName = "undo_last_ai_change";
      args = {};
      body = "Requested undo of your last applicable AI change.";
    } else if (action === "transcript") {
      if (!this.flags.THINKING_CANVAS_DECISIONS_TRANSCRIPT)
        return this.reject("transcript_disabled", started);
      const sourceSession = confident(decision.answers.source);
      const destination = confident(decision.answers.destination);
      if (
        !sourceSession ||
        sourceSession === "none" ||
        !destination ||
        (destination !== "new" && byKey.get(destination)?.type !== "document")
      )
        return this.reject(
          "transcript_source_or_destination_uncertain",
          started,
        );
      // Full source is retained by completeAiRun, not sent to Decisions or reconstructed here.
      toolName = "create_conversation_document";
      args = {
        kind: "transcript",
        sourceSession,
        destinationDocumentId:
          destination === "new" ? null : byKey.get(destination)!.id,
        title: "Conversation transcript",
        text: "",
      };
      body = "Saved the complete available conversation transcript.";
    } else return this.reject("action_uncertain_or_unsupported", started);
    if (!input.allowedToolNames.includes(toolName))
      return this.reject("tool_not_allowed", started);
    const parsed = AI_TOOL_REGISTRY[toolName].argumentsSchema.safeParse(args);
    if (!parsed.success) return this.reject("invalid_arguments", started);
    input.signal?.throwIfAborted();
    this.report("direct_action", started, eligibility);
    return {
      telemetry,
      spokenConfirmationRequired:
        decision.answers.spokenConfirmation?.type !== "noul" ||
        decision.answers.spokenConfirmation.noul >= 0.05,
      status: "completed",
      requestId: input.invocation.idempotencyKey,
      reply: { body, evidence: [], contextualTargetObjectIds: [] },
      toolCalls: [
        { callKey: "decisions-bounded-1", toolName, arguments: parsed.data },
      ],
    };
  }
}
