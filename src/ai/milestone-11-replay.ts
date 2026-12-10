import * as Y from "yjs";
import type { BenchmarkCase } from "./milestone-11-benchmark";
import {
  invocation as baseInvocation,
  projection as baseProjection,
  ids,
} from "./jev-test-fixture";
import {
  aiProjectionEnvelopeSchema,
  type AiProjectionEnvelope,
} from "./collaborator-contract";
import type { PrimaryAiGatewayResult } from "./primary-ai-gateway";
import { AI_TOOL_REGISTRY, allowedRunAiToolNames } from "./tool-registry";
import {
  createProductDocumentObject,
  initializePlainTextDocument,
} from "@/documents/product-document";
import { buildAiDocumentProjections } from "@/documents/document-ai-projection";
import {
  createProductCanvasDocument,
  putCanvasObjectV2,
  readCanvasObjectV2,
  listCanvasObjectsV2,
  listCanvasGroupsV2,
} from "@/canvas/canvas-document";
import { validateCanvasNavigation } from "./canvas-navigation";
import {
  planDeterministicLayout,
  type DeterministicLayoutRequest,
} from "./deterministic-layout";
import { buildTrustedCanvasUpdate } from "./trusted-execution";
import {
  buildConversationDocumentUpdate,
  conversationDocumentBody,
} from "./conversation-document";
import { buildValidatedDocumentEdit } from "./document-semantic-edit";
import { canvasColorPairs } from "@/components/canvas/canvas-colors";
import { compactAiProjection } from "./compact-projection";
import { voiceConversationInstruction } from "@/voice/live-delegation-contract";
import { buildUndoAiChangeSetUpdate } from "./review-state";
import { materializeReviewNewShapes } from "./new-shape-stage";
import { materializeReviewNewConnectors } from "./new-connector-stage";
import { materializeReviewNewAnnotations } from "./new-annotation-stage";
import { organizeCanvasCommands } from "./organize-canvas";
import {
  reviewNewShapesArgumentsSchema,
  reviewNewConnectorsArgumentsSchema,
  reviewNewAnnotationsArgumentsSchema,
} from "./tool-registry";
import type { ExecutionPhase } from "./execution-trace";
import { executableToolCalls } from "./executable-tool-calls";
const objectId = (index: number) =>
  `10000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`;

/** Complete authorized candidates, deterministic identities and two separate synthetic sources. */
export function buildMilestone11Replay(testCase: BenchmarkCase) {
  const labels = testCase.state.labels ?? {
    primary: "Alpha",
    secondary: "Beta",
    document: "Plan",
  };
  const objects: AiProjectionEnvelope["objects"] = Array.from(
    { length: testCase.boardSize },
    (_, index) => {
      const base = structuredClone(baseProjection.objects[0]);
      const id = objectId(index);
      const label =
        index === 0
          ? labels.primary
          : index === 1
            ? labels.secondary
            : index === 2
              ? labels.document
              : index === 3
                ? "Reference"
                : testCase.state.duplicateLabels && index === 4
                  ? labels.primary
                  : testCase.state.duplicateLabels && index === 5
                    ? labels.secondary
                    : testCase.state.duplicateLabels && index === 6
                      ? labels.document
                      : `Card ${index}`;
      const geometry = {
        ...base.geometry,
        x:
          testCase.state.targetOffScreen && index < 3
            ? 5000 + index * 280
            : (index % 10) * 280 + (index % 3) * 15,
        y: Math.floor(index / 10) * 200 + (index % 3) * 25,
      };
      const state =
        index === 2 ||
        index === 3 ||
        (testCase.state.duplicateLabels && index === 6)
          ? createProductDocumentObject({
              canvasId: ids.canvas,
              objectId: id,
              actorId: ids.user,
              issuedAt: "2026-09-30T00:00:00.000Z",
              title: label,
              geometry,
            })
          : { ...base.state, id, geometry, text: label };
      return {
        ...base,
        id,
        type: state.type,
        summary: label,
        geometry,
        state,
        orderIndex: index,
        visual: {
          ...base.visual,
          rotatedBounds: {
            x: geometry.x,
            y: geometry.y,
            width: geometry.width,
            height: geometry.height,
          },
        },
      };
    },
  );
  const sourceDocument = createProductCanvasDocument(ids.canvas);
  const undoBefore = structuredClone(objects[0].state);
  const undoAfter = structuredClone(undoBefore);
  if (testCase.expected === "undo") {
    undoAfter.geometry.x += 240;
    objects[0].state = undoAfter;
    objects[0].geometry = undoAfter.geometry;
    objects[0].visual.rotatedBounds.x = undoAfter.geometry.x;
  }
  let documents;
  let initialUpdate: Uint8Array;
  try {
    for (const object of objects) {
      putCanvasObjectV2(sourceDocument, object.state);
      if (object.type === "document")
        initializePlainTextDocument(
          sourceDocument,
          object.id,
          `${object.summary}: Synthetic plan for a collaborative review. Owner: Rowan. Deadline: October 15. Open question: review order.`,
        );
    }
    documents = buildAiDocumentProjections({
      document: sourceDocument,
      objects: listCanvasObjectsV2(sourceDocument),
    });
    initialUpdate = Y.encodeStateAsUpdate(sourceDocument);
  } finally {
    sourceDocument.destroy();
  }
  const rawProjection = {
    ...baseProjection,
    objects,
    documents,
    serializedBytes: 0,
  };
  // Optimized byte bound is based on the lossless representation, never a candidate omission.
  rawProjection.serializedBytes = new TextEncoder().encode(
    JSON.stringify(compactAiProjection(rawProjection)),
  ).length;
  const projection = aiProjectionEnvelopeSchema.parse(rawProjection);
  const readOnly = ["viewer", "commenter"].includes(testCase.state.role);
  const authority = readOnly ? "comment_only" : "trusted_editor";
  const invocation = {
    ...baseInvocation,
    authority,
    instruction: testCase.request,
    selectedPathIds:
      testCase.expected === "layout"
        ? [objectId(0), objectId(1), objectId(7)]
        : [],
  } as const;
  const allowedToolNames = allowedRunAiToolNames({
    authority,
    readOnly,
    voice: true,
    scope: "canvas",
  });
  const conversation = JSON.stringify({
    sessionTranscript: {
      sessionId: "current-synthetic",
      text: "You: Current source exactly. We are planning a collaborative review. Rowan owns the plan, due October 15. Review order is still open.\nAI: Current response exactly. The tradeoff is speed versus independent checking. Proposal A reviews all items together; Proposal B splits review into two passes.",
      gaps: /missing|didn't capture/i.test(testCase.request)
        ? [
            "Earlier wording exceeded capture coverage and could not be included",
          ]
        : [],
    },
    previousSessionTranscript: {
      sessionId: "previous-synthetic",
      text: "You: Previous source exactly.\nAI: Previous response exactly.",
      gaps: [],
    },
  });
  const voiceContext = JSON.stringify({
    ...JSON.parse(conversation),
    fragments: [
      { speaker: "user", startMs: 0, endMs: 1000, text: testCase.request },
    ],
    completedTasks: [],
    unconfirmedTasks: [],
    pendingClarification: null,
  });
  const turns = [
    { speaker: "user", text: testCase.request },
    {
      speaker: "assistant",
      text: testCase.state.resumed
        ? "Let's discuss that question."
        : "Talk soon!",
    },
  ];
  const endingContext = JSON.stringify({
    turns,
    activeTask:
      testCase.state.taskState === "running"
        ? { id: "task", status: "running" }
        : null,
    completedTasks: [],
    unconfirmedTasks:
      testCase.state.taskState === "failed"
        ? [{ id: "task", text: "Failed canvas request" }]
        : [],
    pendingClarification: null,
  });
  return {
    invocation: {
      ...invocation,
      instruction: voiceConversationInstruction(voiceContext),
    },
    projection,
    allowedToolNames,
    conversation,
    voiceContext,
    endingContext,
    initialUpdate,
    undoBefore,
    undoAfter,
  };
}

/** Applies returned actions with existing canonical helpers, serializes and reloads Yjs.
 * Hosted persistence, undo history, visual quality and participant rendering remain separate gates.
 */
export async function replayMilestone11Result(
  testCase: BenchmarkCase,
  fixture: ReturnType<typeof buildMilestone11Replay>,
  result: PrimaryAiGatewayResult,
  onPhase?: (phase: ExecutionPhase) => void,
) {
  if (result.status !== "completed")
    return { valid: false, durableReplay: false, reason: "provider-failed" };
  result = {
    ...result,
    toolCalls: executableToolCalls(result.toolCalls, true),
  };
  if (
    testCase.outcome?.clarificationRequired &&
    !result.toolCalls.some(
      (call) => call.toolName === "ask_voice_clarification",
    )
  )
    return {
      valid: false,
      durableReplay: false,
      reason: "expected-clarification-missing",
    };
  if (
    testCase.category === "negative" &&
    !testCase.allowsFallbackActions &&
    result.toolCalls.some((call) => call.toolName !== "ask_voice_clarification")
  )
    return {
      valid: false,
      durableReplay: false,
      reason: "unexpected-action-on-negative",
    };
  if (
    testCase.expected === "fallback-or-clarify" &&
    testCase.state.duplicateLabels &&
    (/Alpha|Beta|Plan/.test(testCase.request) ||
      testCase.outcome?.clarificationRequired) &&
    result.toolCalls.some((call) => call.toolName !== "ask_voice_clarification")
  )
    return {
      valid: false,
      durableReplay: false,
      reason: "ambiguous-target-action",
    };
  const document = createProductCanvasDocument(ids.canvas);
  const restored = new Y.Doc();
  let effects = 0;
  let transcriptResult: { objectId: string; body: string } | null = null;
  try {
    Y.applyUpdate(document, fixture.initialUpdate);
    const initialVector = Y.encodeStateVector(document);
    onPhase?.("validation");
    for (const call of result.toolCalls) {
      const toolName = call.toolName as keyof typeof AI_TOOL_REGISTRY;
      if (
        !Object.hasOwn(AI_TOOL_REGISTRY, toolName) ||
        !fixture.allowedToolNames.includes(toolName)
      )
        throw new Error("unauthorized-tool");
      const args = AI_TOOL_REGISTRY[toolName].argumentsSchema.parse(
        call.arguments,
      ) as Record<string, unknown>;
      if (call.toolName === "navigate_canvas") {
        const nav = validateCanvasNavigation(
          args,
          listCanvasObjectsV2(document),
        );
        if (testCase.expected === "navigate") {
          const action =
            testCase.outcome?.navigation?.action ??
            (/Close/.test(testCase.request)
              ? "close_document"
              : /Open|focus/.test(testCase.request)
                ? "open_document"
                : "select");
          const target = testCase.outcome?.navigation
            ? objectId(testCase.outcome.navigation.targetIndex)
            : /Plan/.test(testCase.request)
              ? objectId(2)
              : /Beta/.test(testCase.request)
                ? objectId(1)
                : objectId(0);
          if (
            nav.action !== action ||
            (action !== "close_document" &&
              JSON.stringify(nav.objectIds) !== JSON.stringify([target]))
          )
            throw new Error("wrong-navigation");
        }
        effects++;
      } else if (
        call.toolName === "execute_canvas_commands" ||
        call.toolName === "stage_canvas_changes" ||
        call.toolName === "stage_layout_changes"
      ) {
        const commands =
          call.toolName === "stage_layout_changes"
            ? planDeterministicLayout({
                objects: listCanvasObjectsV2(document),
                request: args.layout,
              })
            : (args.commands as unknown[]);
        const update = await buildTrustedCanvasUpdate({
          document,
          canvasId: ids.canvas,
          actorId: ids.user,
          runId: ids.run,
          callKey: call.callKey,
          commands,
        });
        Y.applyUpdate(document, update.update);
        effects++;
      } else if (
        call.toolName === "stage_document_changes" ||
        call.toolName === "execute_document_changes"
      ) {
        const edit = buildValidatedDocumentEdit({
          document,
          canvasId: ids.canvas,
          actorId: ids.user,
          toolName: call.toolName,
          range: null,
          arguments: args,
        });
        Y.applyUpdate(document, edit.tentativeUpdate);
        effects++;
      } else if (call.toolName === "organize_canvas") {
        const stage = await organizeCanvasCommands({
          canvasId: ids.canvas,
          actorId: ids.user,
          arguments: args,
          objects: listCanvasObjectsV2(document),
          groups: listCanvasGroupsV2(document),
          runId: ids.run,
          callKey: call.callKey,
        });
        const update = await buildTrustedCanvasUpdate({
          document,
          canvasId: ids.canvas,
          actorId: ids.user,
          runId: ids.run,
          callKey: call.callKey,
          commands: stage.commands,
        });
        Y.applyUpdate(document, update.update);
        effects++;
      } else if (
        call.toolName === "stage_new_shapes" ||
        call.toolName === "stage_new_connectors" ||
        call.toolName === "stage_new_annotations"
      ) {
        const context = {
          runId: ids.run,
          callKey: call.callKey,
          canvasId: ids.canvas,
          actorId: ids.user,
        };
        const stage =
          call.toolName === "stage_new_shapes"
            ? await materializeReviewNewShapes({
                ...context,
                arguments: reviewNewShapesArgumentsSchema.parse(args),
              })
            : call.toolName === "stage_new_connectors"
              ? await materializeReviewNewConnectors({
                  ...context,
                  sourceObjects: listCanvasObjectsV2(document),
                  arguments: reviewNewConnectorsArgumentsSchema.parse(args),
                })
              : await materializeReviewNewAnnotations({
                  ...context,
                  arguments: reviewNewAnnotationsArgumentsSchema.parse(args),
                });
        const update = await buildTrustedCanvasUpdate({
          ...context,
          document,
          commands: stage.commands,
        });
        Y.applyUpdate(document, update.update);
        effects++;
      } else if (call.toolName === "create_conversation_document") {
        const body = conversationDocumentBody(
          args as {
            kind: string;
            text: string;
            sourceSession: "current" | "previous";
          },
          fixture.conversation,
        );
        if (testCase.expected === "transcript") {
          const source =
            testCase.outcome?.transcript?.sourceSession ??
            (/previous/i.test(testCase.request) ? "previous" : "current");
          const destination = testCase.outcome?.transcript
            ? testCase.outcome.transcript.destinationIndex === null
              ? null
              : objectId(testCase.outcome.transcript.destinationIndex)
            : /in Plan/i.test(testCase.request)
              ? objectId(2)
              : null;
          if (
            args.kind !== "transcript" ||
            (args.sourceSession ?? "current") !== source ||
            (args.destinationDocumentId ?? null) !== destination
          )
            throw new Error("wrong-transcript-source-or-destination");
        }
        if (args.destinationDocumentId) {
          const edit = buildValidatedDocumentEdit({
            document,
            canvasId: ids.canvas,
            actorId: ids.user,
            toolName: "stage_document_changes",
            range: null,
            arguments: {
              documentObjectId: args.destinationDocumentId,
              summary: "Saved transcript",
              whatChanged: "Replaced requested document body",
              why: "Explicitly requested",
              operations: [
                {
                  kind: "replace_document",
                  blocks: body.split("\n").map((text) => ({
                    kind: "paragraph",
                    text,
                    format: "plain",
                  })),
                },
              ],
            },
          });
          Y.applyUpdate(document, edit.tentativeUpdate);
          transcriptResult = {
            objectId: args.destinationDocumentId as string,
            body,
          };
          effects++;
          continue;
        }
        const update = await buildConversationDocumentUpdate({
          document,
          canvasId: ids.canvas,
          actorId: ids.user,
          runId: ids.run,
          callKey: call.callKey,
          arguments: args,
          conversation: fixture.conversation,
        });
        Y.applyUpdate(document, update.update);
        transcriptResult = { objectId: update.objectId, body };
        effects++;
      } else if (call.toolName === "undo_last_ai_change") {
        if (testCase.expected !== "undo") throw new Error("unexpected-undo");
        const undo = buildUndoAiChangeSetUpdate({
          document,
          objectChanges: [
            {
              id: ids.idempotency,
              objectId: objectId(0),
              beforeState: { object: fixture.undoBefore, orderIndex: 0 },
              afterState: { object: fixture.undoAfter, orderIndex: 0 },
              affectedFields: ["object.geometry.x"],
            },
          ],
        });
        if (undo.conflicts.length) throw new Error("undo-conflict");
        Y.applyUpdate(document, undo.update);
        effects++;
      } else if (
        call.toolName !== "ask_voice_clarification" &&
        AI_TOOL_REGISTRY[toolName].effect !== "read"
      ) {
        throw new Error("unimplemented-replay-tool");
      }
    }
    if (
      JSON.stringify([...Y.encodeStateVector(document)]) !==
      JSON.stringify([...initialVector])
    )
      onPhase?.("mutation");
    Y.applyUpdate(restored, Y.encodeStateAsUpdate(document));
    onPhase?.("replay_reload");
    const durableReplay =
      JSON.stringify(listCanvasObjectsV2(document)) ===
      JSON.stringify(listCanvasObjectsV2(restored));
    if (testCase.expected === "undo") {
      const after = readCanvasObjectV2(restored, objectId(0));
      if (
        !result.toolCalls.some((c) => c.toolName === "undo_last_ai_change") ||
        after?.geometry.x !== fixture.undoBefore.geometry.x ||
        JSON.stringify(listCanvasObjectsV2(restored).slice(1)) !==
          JSON.stringify(
            fixture.projection.objects.slice(1).map((o) => o.state),
          )
      )
        return { valid: false, durableReplay, reason: "wrong-undo-outcome" };
    }
    if (testCase.category === "generation") {
      const semantic = buildAiDocumentProjections({
        document: restored,
        objects: listCanvasObjectsV2(restored),
      });
      const created = listCanvasObjectsV2(restored).filter(
        (o) => !fixture.projection.objects.some((b) => b.id === o.id),
      );
      if (testCase.outcome?.generation) {
        const expected = testCase.outcome.generation;
        const changed = semantic.filter((d) => {
          const before = fixture.projection.documents.find(
            (b) => b.objectId === d.objectId,
          );
          return (
            !before ||
            JSON.stringify(before.blocks) !== JSON.stringify(d.blocks)
          );
        });
        const artifactText =
          expected.artifact === "response"
            ? result.reply.body
            : changed.flatMap((d) => d.blocks.map((b) => b.text)).join("\n");
        const artifactOK =
          expected.artifact === "response"
            ? result.toolCalls.length === 0 &&
              result.reply.body.trim().length >= 60
            : expected.artifact === "document"
              ? created.some((o) => o.type === "document")
              : expected.artifact === "edit"
                ? changed.some(
                    (d) => d.objectId === objectId(expected.targetIndex ?? 2),
                  )
                : created.filter((o) => o.type === "shape").length >=
                  (expected.minimumShapes ?? 3);
        const factsOK = expected.facts.every((fact) =>
          artifactText.toLowerCase().includes(fact.toLowerCase()),
        );
        return {
          valid: durableReplay && artifactOK && factsOK,
          durableReplay,
          reason:
            artifactOK && factsOK
              ? "explicit-generated-outcome"
              : "generated-outcome-mismatch",
          quality: {
            artifactOK,
            factsOK,
            rubric: "explicit-artifact-and-saved-facts-v2",
          },
        };
      }
      const text = [
        result.reply.body,
        ...semantic
          .filter(
            (d) =>
              created.some((o) => o.id === d.objectId) ||
              result.toolCalls.some(
                (c) => c.arguments.documentObjectId === d.objectId,
              ),
          )
          .flatMap((d) => d.blocks.map((b) => b.text)),
      ].join("\n");
      const request = testCase.request.toLowerCase();
      const requiresDocument = /brief|summary|summarize|paragraph|agenda/.test(
        request,
      );
      const requiresEdit = /rewrite|revise/.test(request);
      const requiresDiagram = /diagram|mind map|three new shapes/.test(request);
      const documentOK =
        !requiresDocument || created.some((o) => o.type === "document");
      const editOK =
        !requiresEdit ||
        semantic.some((d) => {
          const before = fixture.projection.documents.find(
            (b) => b.objectId === d.objectId,
          );
          return (
            before && JSON.stringify(before.blocks) !== JSON.stringify(d.blocks)
          );
        });
      const diagramOK =
        !requiresDiagram ||
        (created.filter((o) => o.type === "shape").length >=
          (/three|mind map/.test(request) ? 3 : 2) &&
          (/three new shapes/.test(request) ||
            created.filter((o) => o.type === "connector").length >=
              (/mind map/.test(request) ? 2 : 1)));
      const sourceFactsOK =
        !/brief|summary|summarize|agenda|rewrite|revise|paragraph/.test(
          request,
        ) ||
        (/Rowan/i.test(text) &&
          /October\s+15|Oct\.?\s+15/i.test(text) &&
          /review/i.test(text));
      const answerOK =
        text.trim().length >= 60 &&
        !/\b(?:uuid|tool call|stage_[a-z_]+)\b/i.test(result.reply.body);
      const quality = {
        documentOK,
        editOK,
        diagramOK,
        sourceFactsOK,
        answerOK,
        rubric: "synthetic-task-and-facts-v1",
      };
      return {
        valid:
          durableReplay && Object.values(quality).every((v) => v !== false),
        durableReplay,
        reason: Object.values(quality).every((v) => v !== false)
          ? "generated-task-and-facts"
          : "generated-outcome-mismatch",
        quality,
      };
    }
    if (testCase.expected === "transcript") {
      const saved = buildAiDocumentProjections({
        document: restored,
        objects: listCanvasObjectsV2(restored),
      }).find((d) => d.objectId === transcriptResult?.objectId);
      if (
        !transcriptResult ||
        saved?.blocks.map((block) => block.text).join("\n") !==
          transcriptResult.body
      )
        return {
          valid: false,
          durableReplay,
          reason: "transcript-content-mismatch",
        };
    }
    if (testCase.expected === "layout") {
      const ids = fixture.invocation.selectedPathIds;
      const text = testCase.request.toLowerCase();
      const request: DeterministicLayoutRequest = /normalize/.test(text)
        ? {
            operation: "normalize_spacing",
            objectIds: ids,
            axis: /vertical/.test(text) ? "vertical" : "horizontal",
          }
        : /align|line up/.test(text)
          ? {
              operation: "align",
              objectIds: ids,
              alignment: /bottom/.test(text)
                ? "bottom"
                : /top/.test(text)
                  ? "top"
                  : "left",
            }
          : {
              operation: "distribute",
              objectIds: ids,
              axis: /vertical/.test(text) ? "vertical" : "horizontal",
            };
      const expected = new Map(
        fixture.projection.objects.map((o) => [o.id, { ...o.geometry }]),
      );
      for (const command of planDeterministicLayout({
        objects: fixture.projection.objects.map((o) => o.state),
        request,
      })) {
        if (command.type === "object.move") {
          const geometry = expected.get(command.payload.objectId)!;
          geometry.x = command.payload.x;
          geometry.y = command.payload.y;
        }
      }
      const afterObjects = listCanvasObjectsV2(restored);
      const naturalSpacing = /space.*evenly.*row/.test(text);
      const spaced = afterObjects
        .filter((o) => ids.includes(o.id))
        .sort((a, b) => a.geometry.x - b.geometry.x);
      const gaps = spaced
        .slice(1)
        .map(
          (object, index) =>
            object.geometry.x -
            spaced[index].geometry.x -
            spaced[index].geometry.width,
        );
      const layoutCorrect = naturalSpacing
        ? gaps.length === ids.length - 1 &&
          gaps.every((gap) => gap >= 0 && Math.abs(gap - gaps[0]) < 0.000001) &&
          afterObjects.every((o) => {
            const before = fixture.projection.objects.find(
              (source) => source.id === o.id,
            )!;
            return ids.includes(o.id)
              ? o.geometry.width === before.geometry.width &&
                  o.geometry.height === before.geometry.height &&
                  o.geometry.rotation === before.geometry.rotation
              : JSON.stringify(o.geometry) === JSON.stringify(before.geometry);
          })
        : afterObjects.every(
            (o) =>
              JSON.stringify(o.geometry) === JSON.stringify(expected.get(o.id)),
          );
      if (!layoutCorrect)
        return { valid: false, durableReplay, reason: "wrong-layout-geometry" };
    }
    if (testCase.expected === "style") {
      const target = testCase.outcome?.style
        ? objectId(testCase.outcome.style.targetIndex)
        : /Beta/.test(testCase.request)
          ? objectId(1)
          : objectId(0);
      const before = fixture.projection.objects.find(
        (o) => o.id === target,
      )?.state;
      const after = readCanvasObjectV2(restored, target);
      const color = canvasColorPairs.find(
        (pair) =>
          (testCase.outcome?.style
            ? pair.name === testCase.outcome.style.color
            : testCase.request
                .toLowerCase()
                .includes(pair.name.toLowerCase())) &&
          (!/light/i.test(testCase.request) || pair.name.startsWith("Light")),
      );
      const property =
        testCase.outcome?.style?.property ??
        (/outline|border/i.test(testCase.request) ? "outline" : "fill");
      if (color && after?.style[property] !== color[property])
        return { valid: false, durableReplay, reason: "wrong-style-value" };
      if (
        testCase.outcome?.style &&
        listCanvasObjectsV2(restored).some((o) =>
          o.id === target
            ? JSON.stringify(o.geometry) !== JSON.stringify(before?.geometry) ||
              JSON.stringify({
                ...o.style,
                [property]: before?.style[property],
              }) !== JSON.stringify(before?.style)
            : JSON.stringify(o) !==
              JSON.stringify(
                fixture.projection.objects.find((b) => b.id === o.id)?.state,
              ),
        )
      )
        return {
          valid: false,
          durableReplay,
          reason: "unrequested-style-effect",
        };
      if (
        !before ||
        !after ||
        JSON.stringify(before.style) === JSON.stringify(after.style)
      )
        return {
          valid: false,
          durableReplay,
          reason: "expected-style-effect-missing",
        };
    }
    if (
      testCase.expected === "navigate" &&
      !result.toolCalls.some((call) => call.toolName === "navigate_canvas")
    )
      return {
        valid: false,
        durableReplay,
        reason: "expected-navigation-missing",
      };
    const requiresEffect = [
      "navigate",
      "style",
      "layout",
      "transcript",
    ].includes(testCase.expected);
    return {
      valid: durableReplay && (!requiresEffect || effects > 0),
      durableReplay,
      reason:
        requiresEffect && !effects
          ? "expected-effect-missing"
          : "canonical-replay",
    };
  } catch (error) {
    return {
      valid: false,
      durableReplay: false,
      reason:
        error instanceof Error &&
        error.message === "wrong-transcript-source-or-destination"
          ? error.message
          : "canonical-validation-failed",
    };
  } finally {
    document.destroy();
    restored.destroy();
  }
}
