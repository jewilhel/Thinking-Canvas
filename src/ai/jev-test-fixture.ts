import type {
  AiInvocation,
  AiProjectionEnvelope,
} from "./collaborator-contract";
import { AI_CANVAS_DESIGN_TOKENS } from "./visual-grounding";
export const ids = {
  run: "00000000-0000-4000-8000-000000000001",
  canvas: "00000000-0000-4000-8000-000000000002",
  comment: "00000000-0000-4000-8000-000000000003",
  user: "00000000-0000-4000-8000-000000000004",
  idempotency: "00000000-0000-4000-8000-000000000005",
  object: "00000000-0000-4000-8000-000000000006",
};

export const invocation: AiInvocation = {
  runId: ids.run,
  canvasId: ids.canvas,
  commentId: ids.comment,
  replyId: null,
  requestedBy: ids.user,
  idempotencyKey: ids.idempotency,
  authority: "comment_only",
  instruction: "What assumption should we challenge?",
  selectedPathIds: [],
};

export const projection: AiProjectionEnvelope = {
  version: 2,
  canvasId: ids.canvas,
  objects: [
    {
      id: ids.object,
      type: "shape",
      summary: "Customers will adopt the workflow without training.",
      geometry: {
        x: 0,
        y: 0,
        width: 200,
        height: 120,
        rotation: 0,
      },
      groupId: null,
      orderIndex: 0,
      relationshipIds: [],
      state: {
        schemaVersion: 2,
        id: ids.object,
        canvasId: ids.canvas,
        createdBy: ids.user,
        createdAt: "2026-08-26T12:00:00.000Z",
        updatedAt: "2026-08-26T12:00:00.000Z",
        type: "shape",
        shape: "rectangle",
        text: "Customers will adopt the workflow without training.",
        geometry: { x: 0, y: 0, width: 200, height: 120, rotation: 0 },
        style: {
          fill: "#ffffff",
          outline: "#18181b",
          outlineWidth: 2,
          fontFamily: "Inter",
          fontSize: 16,
          textColor: "#18181b",
        },
      },
      visual: {
        rotatedBounds: { x: 0, y: 0, width: 200, height: 120 },
        estimatedTextLines: 2,
        estimatedTextClipped: false,
        overlappingObjectIds: [],
      },
    },
  ],
  commentThreads: [],
  documents: [],
  designTokens: AI_CANVAS_DESIGN_TOKENS,
  serializedBytes: 512,
  truncated: false,
};
