import * as Y from "yjs";
import { describe, expect, it } from "vitest";
import { buildUndoAiChangeSetUpdate } from "./review-state";

import {
  buildTrustedCanvasUpdate,
  stableAiToolCommandId,
} from "@/ai/trusted-execution";
import {
  createProductCanvasDocument,
  putCanvasObjectV2,
  readCanvasObjectV2,
  readCanvasOrderV2,
  setCanvasObjectField,
  type CanvasObjectV2,
} from "@/canvas/canvas-document";

const canvasId = "20000000-0000-4000-8000-000000000001";
const actorId = "10000000-0000-4000-8000-000000000001";
const runId = "80000000-0000-4000-8000-000000000001";
const shapeId = "61000000-0000-4000-8000-000000000001";
const secondShapeId = "61000000-0000-4000-8000-000000000002";
const connectorId = "61000000-0000-4000-8000-000000000003";
const textId = "61000000-0000-4000-8000-000000000004";
const tableId = "61000000-0000-4000-8000-000000000005";
const createdId = "61000000-0000-4000-8000-000000000006";
const duplicatedId = "61000000-0000-4000-8000-000000000007";
const groupId = "61000000-0000-4000-8000-000000000008";
const timestamp = "2026-08-25T09:00:00.000Z";

const style = {
  fill: "#ffffff" as string | null,
  outline: "#334155",
  outlineWidth: 2,
  fontFamily: "Inter, ui-sans-serif, system-ui, sans-serif",
  fontSize: 16,
};

it("undoes red then blue back to the original palette while preserving a later human style edit", async () => {
  const document = createProductCanvasDocument(canvasId);
  const before = shape(shapeId, 20);
  before.style = { ...before.style, fill: "#fb923c", outline: "#c2410c" };
  putCanvasObjectV2(document, before);
  const execution = await buildTrustedCanvasUpdate({
    document,
    canvasId,
    actorId,
    runId,
    callKey: "blue-swatch",
    commands: [
      {
        type: "object.style",
        payload: {
          objectId: shapeId,
          style: { fill: "#38bdf8", outline: "#0369a1" },
        },
      },
    ],
  });
  Y.applyUpdate(document, execution.update);
  const after = readCanvasObjectV2(document, shapeId)!;
  expect(after.style).toEqual({
    ...before.style,
    fill: "#38bdf8",
    outline: "#0369a1",
  });
  const redExecution = await buildTrustedCanvasUpdate({
    document,
    canvasId,
    actorId,
    runId,
    callKey: "red-swatch",
    commands: [
      {
        type: "object.style",
        payload: {
          objectId: shapeId,
          style: { fill: "#f87171", outline: "#b91c1c" },
        },
      },
    ],
  });
  Y.applyUpdate(document, redExecution.update);
  const red = readCanvasObjectV2(document, shapeId)!;
  setCanvasObjectField(document, shapeId, ["style", "outlineWidth"], 7);
  const redUndo = buildUndoAiChangeSetUpdate({
    document,
    objectChanges: [
      {
        id: "71000000-0000-4000-8000-000000000002",
        objectId: shapeId,
        beforeState: { object: after, orderIndex: 0 },
        afterState: { object: red, orderIndex: 0 },
        affectedFields: ["object.style.fill", "object.style.outline"],
      },
    ],
  });
  Y.applyUpdate(document, redUndo.update);
  expect(redUndo.conflicts).toEqual([]);
  expect(readCanvasObjectV2(document, shapeId)?.style).toEqual({
    ...after.style,
    outlineWidth: 7,
  });
  const undo = buildUndoAiChangeSetUpdate({
    document,
    objectChanges: [
      {
        id: "71000000-0000-4000-8000-000000000001",
        objectId: shapeId,
        beforeState: { object: before, orderIndex: 0 },
        afterState: { object: after, orderIndex: 0 },
        affectedFields: ["object.style.fill", "object.style.outline"],
      },
    ],
  });
  Y.applyUpdate(document, undo.update);
  expect(undo.conflicts).toEqual([]);
  expect(readCanvasObjectV2(document, shapeId)?.style).toEqual({
    ...before.style,
    outlineWidth: 7,
  });
});

function shape(id: string, x: number): CanvasObjectV2 {
  return {
    schemaVersion: 2,
    id,
    canvasId,
    createdBy: actorId,
    createdAt: timestamp,
    updatedAt: timestamp,
    type: "shape",
    shape: "rectangle",
    text: "Idea",
    geometry: { x, y: 40, width: 160, height: 90, rotation: 0 },
    style,
  };
}

function preparedDocument() {
  const document = createProductCanvasDocument(canvasId);
  putCanvasObjectV2(document, shape(shapeId, 20));
  putCanvasObjectV2(document, shape(secondShapeId, 420));
  putCanvasObjectV2(document, {
    schemaVersion: 2,
    id: connectorId,
    canvasId,
    createdBy: actorId,
    createdAt: timestamp,
    updatedAt: timestamp,
    type: "connector",
    start: { kind: "free", x: 180, y: 85 },
    end: { kind: "attached", objectId: secondShapeId, anchor: "left" },
    geometry: { x: 0, y: 0, width: 1, height: 1, rotation: 0 },
    style: { ...style, fill: null },
  });
  putCanvasObjectV2(document, {
    schemaVersion: 2,
    id: textId,
    canvasId,
    createdBy: actorId,
    createdAt: timestamp,
    updatedAt: timestamp,
    type: "text",
    text: "Detail",
    geometry: { x: 20, y: 180, width: 240, height: 80, rotation: 0 },
    style,
  });
  putCanvasObjectV2(document, {
    schemaVersion: 2,
    id: tableId,
    canvasId,
    createdBy: actorId,
    createdAt: timestamp,
    updatedAt: timestamp,
    type: "table",
    cells: [["A"]],
    geometry: { x: 300, y: 180, width: 240, height: 120, rotation: 0 },
    style,
  });
  return document;
}

it("replays three two-note palette transactions and undoes each as a group", async () => {
  const document = preparedDocument();
  const objectIds = [shapeId, secondShapeId];
  const original = objectIds.map((id) => readCanvasObjectV2(document, id)!);
  const history = [];
  for (const [index, palette] of [
    { fill: "#38bdf8", outline: "#0369a1" },
    { fill: "#f87171", outline: "#b91c1c" },
    { fill: "#dcfce7", outline: "#16a34a" },
  ].entries()) {
    const before = objectIds.map((id) => readCanvasObjectV2(document, id)!);
    const transaction = await buildTrustedCanvasUpdate({
      document,
      canvasId,
      actorId,
      runId,
      callKey: `group-palette-${index}`,
      commands: objectIds.map((objectId) => ({
        type: "object.style",
        payload: { objectId, style: palette },
      })),
    });
    expect(transaction.affectedObjectIds).toEqual(objectIds);
    Y.applyUpdate(document, transaction.update);
    const after = objectIds.map((id) => readCanvasObjectV2(document, id)!);
    history.push(
      objectIds.map((objectId, objectIndex) => ({
        id: crypto.randomUUID(),
        objectId,
        beforeState: { object: before[objectIndex], orderIndex: objectIndex },
        afterState: { object: after[objectIndex], orderIndex: objectIndex },
        affectedFields: ["object.style.fill", "object.style.outline"],
      })),
    );
    for (const object of after) expect(object.style).toMatchObject(palette);
  }
  // A later human edit must survive every AI undo.
  setCanvasObjectField(document, shapeId, ["style", "outlineWidth"], 7);
  for (const changes of history.reverse()) {
    const undo = buildUndoAiChangeSetUpdate({
      document,
      objectChanges: changes,
    });
    expect(undo.conflicts).toEqual([]);
    Y.applyUpdate(document, undo.update);
    for (const change of changes) {
      expect(
        readCanvasObjectV2(document, change.objectId)?.style,
      ).toMatchObject({
        fill: change.beforeState.object.style.fill,
        outline: change.beforeState.object.style.outline,
      });
    }
  }
  for (const [index, id] of objectIds.entries()) {
    expect(readCanvasObjectV2(document, id)?.style).toEqual({
      ...original[index].style,
      ...(id === shapeId ? { outlineWidth: 7 } : {}),
    });
  }
});

describe("trusted AI canvas execution", () => {
  it("maps every strict mutation to product invariants in one atomic Yjs update", async () => {
    const document = preparedDocument();
    const before = Y.encodeStateAsUpdate(document);
    const execution = await buildTrustedCanvasUpdate({
      document,
      canvasId,
      actorId,
      runId,
      callKey: "all-product-commands",
      commands: [
        { type: "object.create", payload: { object: shape(createdId, 600) } },
        {
          type: "object.patch",
          payload: { objectId: shapeId, objectType: "shape", text: "Reframed" },
        },
        {
          type: "object.patch",
          payload: { objectId: textId, objectType: "text", text: "Expanded" },
        },
        {
          type: "object.patch",
          payload: {
            objectId: tableId,
            objectType: "table",
            cells: [["A", "B"]],
          },
        },
        { type: "object.move", payload: { objectId: shapeId, x: 80, y: 120 } },
        {
          type: "object.resize",
          payload: { objectId: shapeId, width: 240, height: 140 },
        },
        {
          type: "object.style",
          payload: {
            objectId: shapeId,
            style: { fill: "#fef3c7", fontWeight: "bold" },
          },
        },
        {
          type: "connector.endpoint",
          payload: {
            objectId: connectorId,
            endpoint: "start",
            value: { kind: "attached", objectId: shapeId, anchor: "right" },
          },
        },
        {
          type: "object.reorder",
          payload: { objectId: shapeId, direction: "front" },
        },
        {
          type: "selection.group",
          payload: { objectIds: [shapeId, secondShapeId], groupId },
        },
        { type: "selection.ungroup", payload: { groupId } },
        {
          type: "selection.duplicate",
          payload: { objects: [shape(duplicatedId, 120)] },
        },
        { type: "object.delete", payload: { objectId: createdId } },
      ],
    });

    expect(Y.encodeStateAsUpdate(document)).toEqual(before);
    expect(new Set(execution.commandTypes)).toEqual(
      new Set([
        "object.create",
        "object.patch",
        "object.move",
        "object.resize",
        "object.style",
        "connector.endpoint",
        "object.reorder",
        "selection.group",
        "selection.ungroup",
        "selection.duplicate",
        "object.delete",
      ]),
    );

    const collaborator = new Y.Doc();
    Y.applyUpdate(collaborator, before);
    Y.applyUpdate(collaborator, execution.update);
    expect(readCanvasObjectV2(collaborator, shapeId)).toMatchObject({
      text: "Reframed",
      geometry: { x: 80, y: 120, width: 240, height: 140 },
      style: { fill: "#fef3c7", fontWeight: "bold" },
      groupId: null,
    });
    expect(readCanvasObjectV2(collaborator, textId)).toMatchObject({
      text: "Expanded",
    });
    expect(readCanvasObjectV2(collaborator, tableId)).toMatchObject({
      cells: [["A", "B"]],
    });
    expect(readCanvasObjectV2(collaborator, connectorId)).toMatchObject({
      start: { kind: "attached", objectId: shapeId, anchor: "right" },
    });
    expect(readCanvasObjectV2(collaborator, duplicatedId)).toBeDefined();
    expect(readCanvasObjectV2(collaborator, createdId)).toBeUndefined();
    expect(readCanvasOrderV2(collaborator).at(-2)).toBe(shapeId);
  });

  it("uses a stable tool command identity and rejects command 51 before persistence", async () => {
    await expect(
      Promise.all([
        stableAiToolCommandId({ runId, callKey: "retry" }),
        stableAiToolCommandId({ runId, callKey: "retry" }),
      ]),
    ).resolves.toEqual([
      await stableAiToolCommandId({ runId, callKey: "retry" }),
      await stableAiToolCommandId({ runId, callKey: "retry" }),
    ]);

    const document = preparedDocument();
    await expect(
      buildTrustedCanvasUpdate({
        document,
        canvasId,
        actorId,
        runId,
        callKey: "too-many",
        commands: Array.from({ length: 51 }, (_, index) => ({
          type: "object.move",
          payload: { objectId: shapeId, x: index, y: index },
        })),
      }),
    ).rejects.toThrow();
    expect(readCanvasObjectV2(document, shapeId)?.geometry.x).toBe(20);
  });
});
