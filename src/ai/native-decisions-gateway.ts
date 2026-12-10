import "server-only";
import { explicitPaletteReference } from "@/voice/explicit-palette-reference";
import { canvasColorPairs } from "@/components/canvas/canvas-colors";
import type {
  PrimaryAiGateway,
  PrimaryAiGatewayResult,
} from "./primary-ai-gateway";
import {
  nativeCanvasQuestions,
  type NativeDecisionReceipt,
} from "@/voice/native-decisions-contract";
import { freshParticipantFragmentIndexes } from "@/voice/live-delegation-contract";
import type { parseDecisionsEnvironment } from "./decisions-config";
import type { AiToolName } from "./tool-registry";
export type NativeDecisionScores = {
  threshold: number;
  referenceThreshold: number;
  referenceSupportScore: number;
  lowRiskReferenceEligible: boolean;
  literalReferenceEligible: boolean;
  literalPaletteSupportScore: number;
  paletteJudgmentThreshold: number;
  literalSyntaxMatched: boolean;
  literalColorAgrees: boolean;
  paletteValueSource: "literal" | "model";
  literalReferenceSource?: "selection" | "previous";
  selectedCount: number;
  previousTargetCount: number;
  selectionMatches: boolean;
  questions: Array<{
    name: string;
    probability?: number;
    confidence?: number;
    chosenProbability?: number;
    category?: string;
    distribution?: Array<{ category: string; probability: number }>;
  }>;
};
/** Native judgments construct existing tools; only the canonical executor can apply effects. */
export class NativeDecisionsGateway implements PrimaryAiGateway {
  readonly reviewVisualChange: PrimaryAiGateway["reviewVisualChange"];
  constructor(
    private fallback: PrimaryAiGateway,
    private receipt: NativeDecisionReceipt,
    private diagnostic?: (stage: string, scores?: NativeDecisionScores) => void,
    private flags?: ReturnType<typeof parseDecisionsEnvironment>,
    private voiceContext?: string,
  ) {
    this.reviewVisualChange = fallback.reviewVisualChange?.bind(fallback);
  }
  async request(
    input: Parameters<PrimaryAiGateway["request"]>[0],
  ): Promise<PrimaryAiGatewayResult> {
    input.signal?.throwIfAborted();
    const r = this.receipt;
    const clarify = () => {
      this.diagnostic?.("native_context_changed");
      if (!input.allowedToolNames.includes("ask_voice_clarification"))
        return {
          status: "failed" as const,
          requestId: input.invocation.idempotencyKey,
          errorCode: "native_context_changed",
        };
      return {
        status: "completed" as const,
        requestId: input.invocation.idempotencyKey,
        reply: {
          body: "The canvas context changed before I could apply that. Which objects should I use?",
          evidence: [],
          contextualTargetObjectIds: [],
        },
        toolCalls: [
          {
            callKey: "native-clarify",
            toolName: "ask_voice_clarification" as const,
            arguments: {
              question:
                "The canvas context changed. Which objects should I use?",
            },
          },
        ],
      };
    };
    const fallback = (reason = "native_unsupported_or_uncertain") => {
      this.diagnostic?.(reason);
      this.diagnostic?.("native_responses_fallback");
      return this.fallback.request(input);
    };
    if (
      r.contextRecovery &&
      r.stale &&
      r.outcome === "unavailable" &&
      !r.decision
    )
      return fallback("native_context_recovery_fallback");
    if (r.stale) return clarify();
    let literalReference: ReturnType<typeof explicitPaletteReference>;
    let conversationTargets: unknown;
    if (this.voiceContext) {
      try {
        const context = JSON.parse(this.voiceContext);
        const fresh = freshParticipantFragmentIndexes(context);
        if (r.requestOffsetMs === undefined)
          return fallback("native_missing_request_offset");
        if (!fresh.length) return fallback("native_no_fresh_speech");
        if (fresh.some((i) => context.fragments[i].endMs > r.requestOffsetMs!))
          return fallback("native_newer_speech");
        literalReference = explicitPaletteReference(context);
        conversationTargets = context.conversationalTargetIds;
      } catch {
        return fallback("native_invalid_conversation_context");
      }
    }
    if (r.outcome !== "completed" || !r.decision || input.projection.truncated)
      return fallback();
    const answers = new Map(r.decision.answers.map((a) => [a.name, a]));
    if (answers.size !== r.decision.answers.length) return fallback();
    // Validate the full distribution against the exact choices sent to Live.
    for (const q of nativeCanvasQuestions(r.snapshot)) {
      const a = answers.get(q.name);
      if (!a || a.type !== q.type) return fallback("native_answer_schema");
      if (q.type === "predicate" && a.probability === undefined)
        return fallback("native_missing_predicate");
      if (q.type === "choice") {
        const probabilities = a.probabilities ?? [];
        if (
          new Set(probabilities.map((x) => x.value)).size !==
            probabilities.length ||
          JSON.stringify(probabilities.map((x) => x.value).sort()) !==
            JSON.stringify(q.choices.map((x) => x.value).sort()) ||
          Math.abs(probabilities.reduce((s, x) => s + x.probability, 0) - 1) >
            0.01 ||
          !probabilities.some((x) => x.value === a.choice) ||
          probabilities.some(
            (x) =>
              x.probability >
              (probabilities.find((x) => x.value === a.choice)?.probability ??
                -1) +
                0.000001,
          )
        )
          return fallback(`native_distribution_${q.name}`);
      }
    }
    const choiceSupport = (name: string) => {
      const a = answers.get(name);
      return Math.min(
        a?.confidence ?? 0,
        a?.probabilities?.find((x) => x.value === a.choice)?.probability ?? 0,
      );
    };
    const referenceAnswer = answers.get("reference")!;
    const referenceRunnerUp = Math.max(
      0,
      ...(referenceAnswer.probabilities ?? [])
        .filter((p) => p.value !== referenceAnswer.choice)
        .map((p) => p.probability),
    );
    const completeSupport = answers.get("complete")?.probability ?? 0;
    // A risk policy score, not an estimate of joint correctness.
    const referenceSupportScore =
      (completeSupport +
        choiceSupport("action") +
        choiceSupport("color") +
        choiceSupport("reference")) /
      4;
    const lowRiskReferenceEligible =
      answers.get("action")?.choice === "style" &&
      referenceAnswer.choice === "singular" &&
      r.snapshot.selectedIds.length === 1 &&
      JSON.stringify(r.snapshot.selectedIds) ===
        JSON.stringify(input.invocation.selectedPathIds) &&
      input.projection.objects.some(
        (o) => o.id === r.snapshot.selectedIds[0] && o.type === "shape",
      ) &&
      input.allowedToolNames.includes("undo_last_ai_change") &&
      completeSupport >= 0.99 &&
      choiceSupport("action") >= 0.95 &&
      choiceSupport("color") >= 0.95 &&
      choiceSupport("reference") >= 0.9 &&
      (referenceAnswer.probabilities?.find(
        (p) => p.value === referenceAnswer.choice,
      )?.probability ?? 0) -
        referenceRunnerUp >=
        0.8 &&
      referenceSupportScore >= 0.96 &&
      (answers.get("fillOnly")?.probability ?? 1) <= 0.05 &&
      (answers.get("outlineOnly")?.probability ?? 1) <= 0.05;
    const literalReferenceSource = r.snapshot.selectedIds.length
      ? "selection"
      : "previous";
    const literalTargetIds =
      literalReferenceSource === "selection"
        ? r.snapshot.selectedIds
        : r.snapshot.previousTargetIds;
    const verifiedPrevious =
      this.voiceContext !== undefined &&
      JSON.stringify(conversationTargets) ===
        JSON.stringify(r.snapshot.previousTargetIds);
    const judgmentMargin = (name: string) => {
      const a = answers.get(name)!;
      const chosen =
        a.probabilities?.find((p) => p.value === a.choice)?.probability ?? 0;
      return (
        chosen -
        Math.max(
          0,
          ...(a.probabilities ?? [])
            .filter((p) => p.value !== a.choice)
            .map((p) => p.probability),
        )
      );
    };
    const literalColorAgrees =
      !!literalReference &&
      answers.get("color")?.choice === literalReference.color;
    // An exact supported enum word is a typed value, not a probabilistic color guess.
    // Native intent still gates the action, and the native top color must agree.
    const literalPaletteSupportScore =
      (completeSupport +
        choiceSupport("action") +
        (literalColorAgrees ? 1 : choiceSupport("color")) +
        1) /
      4;
    const literalReferenceEligible =
      !!literalReference &&
      answers.get("action")?.choice === "style" &&
      choiceSupport("action") >= 0.85 &&
      completeSupport >= 0.95 &&
      judgmentMargin("action") >= 0.65 &&
      literalPaletteSupportScore + Number.EPSILON >= 0.95 &&
      literalColorAgrees &&
      (answers.get("fillOnly")?.probability ?? 1) <= 0.05 &&
      (answers.get("outlineOnly")?.probability ?? 1) <= 0.05 &&
      input.allowedToolNames.includes("undo_last_ai_change") &&
      (literalReference.kind === "singular"
        ? literalTargetIds.length === 1
        : literalTargetIds.length >=
          (literalReferenceSource === "previous" ? 2 : 1)) &&
      (literalReferenceSource === "selection" || verifiedPrevious) &&
      JSON.stringify(r.snapshot.selectedIds) ===
        JSON.stringify(input.invocation.selectedPathIds) &&
      literalTargetIds.every((id) =>
        input.projection.objects.some((o) => o.id === id && o.type === "shape"),
      );
    // Construct a closed, content-free view. Never spread provider answers or snapshot data.
    this.diagnostic?.("native_answer_scores", {
      threshold: 0.95,
      referenceThreshold: lowRiskReferenceEligible ? 0.9 : 0.95,
      referenceSupportScore,
      lowRiskReferenceEligible,
      literalReferenceEligible,
      literalPaletteSupportScore,
      paletteJudgmentThreshold: literalReferenceEligible ? 0.85 : 0.95,
      literalSyntaxMatched: !!literalReference,
      literalColorAgrees,
      paletteValueSource: literalReferenceEligible ? "literal" : "model",
      ...(literalReferenceEligible ? { literalReferenceSource } : {}),
      selectedCount: r.snapshot.selectedIds.length,
      previousTargetCount: r.snapshot.previousTargetIds.length,
      selectionMatches:
        JSON.stringify(r.snapshot.selectedIds) ===
        JSON.stringify(input.invocation.selectedPathIds),
      questions: nativeCanvasQuestions(r.snapshot).map((q) => {
        const a = answers.get(q.name)!;
        if (q.type === "predicate")
          return { name: q.name, probability: a.probability };
        const closedCategory = q.name === "action" || q.name === "reference";
        return {
          name: q.name,
          confidence: a.confidence,
          chosenProbability: a.probabilities?.find((x) => x.value === a.choice)
            ?.probability,
          ...(closedCategory
            ? {
                category: a.choice,
                distribution: a.probabilities?.map((x) => ({
                  category: x.value,
                  probability: x.probability,
                })),
              }
            : {}),
        };
      }),
    });
    const selected = (name: string, threshold = 0.95) => {
      const a = answers.get(name);
      return a?.type === "choice" &&
        (a.confidence ?? 0) >= threshold &&
        (a.probabilities?.find((x) => x.value === a.choice)?.probability ??
          0) >= threshold
        ? a.choice
        : undefined;
    };
    if ((answers.get("complete")?.probability ?? 0) < 0.95)
      return fallback("native_incomplete_request");
    const action = selected("action", literalReferenceEligible ? 0.85 : 0.95),
      referenceKind = literalReferenceEligible
        ? literalReference!.kind
        : selected("reference", lowRiskReferenceEligible ? 0.9 : 0.95),
      target = selected("target");
    if (!action || action === "none")
      return fallback("native_action_uncertain");
    if (literalReference && action !== "style")
      return fallback("native_literal_action_conflict");
    if (literalReference && !literalColorAgrees)
      return fallback("native_literal_color_conflict");
    if (action !== "undo" && !referenceKind)
      return fallback("native_reference_uncertain");
    if (
      this.flags &&
      ((action === "select" &&
        !this.flags.THINKING_CANVAS_DECISIONS_NAVIGATION) ||
        (action === "undo" && !this.flags.THINKING_CANVAS_DECISIONS_UNDO) ||
        (action === "style" && !this.flags.THINKING_CANVAS_DECISIONS_STYLING))
    )
      return fallback();
    // Language identifies singular/plural/named wording; verified state supplies IDs.
    // Selection wins over conversational history, including after manual selection.
    const selectedCount = r.snapshot.selectedIds.length;
    const reference =
      referenceKind === "candidate"
        ? "candidate"
        : referenceKind === "plural" && selectedCount > 0
          ? "selection"
          : (referenceKind === "singular" || referenceKind === "implicit") &&
              selectedCount === 1
            ? "selection"
            : selectedCount === 0 &&
                ((referenceKind === "singular" &&
                  r.snapshot.previousTargetIds.length === 1) ||
                  (referenceKind === "plural" &&
                    r.snapshot.previousTargetIds.length > 1))
              ? "previous"
              : undefined;
    if (action !== "undo" && !reference)
      return fallback("native_reference_unresolved");
    let objectIds: string[] = [];
    if (reference === "selection") {
      if (
        JSON.stringify(r.snapshot.selectedIds) !==
        JSON.stringify(input.invocation.selectedPathIds)
      )
        return clarify();
      objectIds = r.snapshot.selectedIds;
    } else if (
      reference === "previous" &&
      input.invocation.selectedPathIds.length === 0 &&
      r.snapshot.previousTargetIds.length > 0
    ) {
      let prior: unknown;
      try {
        prior = this.voiceContext
          ? JSON.parse(this.voiceContext).conversationalTargetIds
          : r.snapshot.previousTargetIds;
      } catch {
        return clarify();
      }
      if (
        JSON.stringify(prior) !== JSON.stringify(r.snapshot.previousTargetIds)
      )
        return clarify();
      objectIds = r.snapshot.previousTargetIds;
    } else if (reference === "candidate" && target && target !== "none") {
      const c = r.snapshot.candidates.find((c) => c.id === target),
        o = input.projection.objects.find((o) => o.id === target);
      if (
        !c ||
        !o ||
        !c.label ||
        !o.summary.toLowerCase().includes(c.label.toLowerCase())
      )
        return clarify();
      objectIds = [target];
    }
    if (
      objectIds.some((id) => !input.projection.objects.some((o) => o.id === id))
    )
      return clarify();
    let toolName: AiToolName, args: Record<string, unknown>, body: string;
    if (action === "undo") {
      toolName = "undo_last_ai_change";
      args = {};
      body = "Undid the latest remaining AI canvas change.";
    } else if (action === "select" && objectIds.length) {
      toolName = "navigate_canvas";
      args = { action: "select", objectIds };
      body = "Selected the requested canvas objects.";
    } else if (
      action === "style" &&
      objectIds.length &&
      objectIds.every((id) =>
        input.projection.objects.some((o) => o.id === id && o.type === "shape"),
      )
    ) {
      const fillOnly = answers.get("fillOnly")!.probability!,
        outlineOnly = answers.get("outlineOnly")!.probability!;
      if (
        (fillOnly > 0.05 && fillOnly < 0.95) ||
        (outlineOnly > 0.05 && outlineOnly < 0.95) ||
        (fillOnly >= 0.95 && outlineOnly >= 0.95)
      )
        return fallback("native_style_surface_uncertain");
      const surface =
        fillOnly >= 0.95 ? "fill" : outlineOnly >= 0.95 ? "outline" : "palette";
      const color = canvasColorPairs.find(
        (c) =>
          c.name ===
          (literalReferenceEligible
            ? literalReference!.color
            : selected("color")),
      );
      if (!color) return fallback("native_color_uncertain");
      toolName = "stage_canvas_changes";
      body = `Applied ${color.name} to the requested objects.`;
      args = {
        summary: body,
        commands: objectIds.map((objectId) => ({
          type: "object.style",
          payload: {
            objectId,
            style:
              surface === "palette"
                ? { fill: color.fill, outline: color.outline }
                : surface === "fill"
                  ? { fill: color.fill }
                  : { outline: color.outline },
          },
        })),
        explanations: objectIds.map((objectId) => ({
          objectId,
          whatChanged: body,
          why: "The participant requested this palette color.",
        })),
      };
    } else return fallback();
    if (!input.allowedToolNames.includes(toolName)) return fallback();
    if (
      literalReferenceEligible &&
      (choiceSupport("action") < 0.95 || choiceSupport("color") < 0.95)
    )
      this.diagnostic?.("native_low_risk_palette_admitted");
    if (literalReferenceEligible)
      this.diagnostic?.(
        literalReferenceSource === "previous"
          ? "native_literal_previous_reference_admitted"
          : "native_literal_reference_admitted",
      );
    if (
      !literalReferenceEligible &&
      lowRiskReferenceEligible &&
      choiceSupport("reference") < 0.95
    )
      this.diagnostic?.("native_low_risk_reference_admitted");
    this.diagnostic?.("native_direct_action");
    return {
      status: "completed",
      requestId: input.invocation.idempotencyKey,
      reply: { body, evidence: [], contextualTargetObjectIds: objectIds },
      toolCalls: [{ callKey: "native-action-1", toolName, arguments: args }],
      spokenConfirmationRequired:
        (answers.get("spokenConfirmation")?.probability ?? 0) >= 0.95,
      telemetry: {
        model: "gpt-6-luna",
        inputTokens: r.decision.usage?.input_tokens ?? 0,
        outputTokens: r.decision.usage?.output_tokens ?? 0,
        latencyMs: 0,
      },
    };
  }
}
