import { describe, expect, it } from "vitest";

import {
  DeterministicLayoutError,
  planDeterministicLayout,
} from "@/ai/deterministic-layout";
import { canvasObjectV2Schema } from "@/canvas/canvas-document";

const canvasId = "20000000-0000-4000-8000-000000000001";
const actorId = "10000000-0000-4000-8000-000000000001";

function shape(id: string, x: number, y: number, text = "Idea") {
  return canvasObjectV2Schema.parse({
    schemaVersion: 2,
    id,
    canvasId,
    createdBy: actorId,
    createdAt: "2026-08-26T12:00:00.000Z",
    updatedAt: "2026-08-26T12:00:00.000Z",
    type: "shape",
    shape: "rectangle",
    text,
    geometry: { x, y, width: 100, height: 60, rotation: 0 },
    style: {
      fill: "#ffffff",
      outline: "#18181b",
      outlineWidth: 2,
      fontFamily: "Inter",
      fontSize: 16,
      textColor: "#18181b",
    },
  });
}

const ids = [
  "61000000-0000-4000-8000-000000000001",
  "61000000-0000-4000-8000-000000000002",
  "61000000-0000-4000-8000-000000000003",
] as const;

describe("deterministic AI layout tools", () => {
  it.each(["horizontal", "vertical"] as const)(
    "distributes unequal sizes with equal gaps and fixed endpoints on the %s axis",
    (axis) => {
      const objects = [
        shape(ids[0], 0, 0),
        shape(ids[1], 170, 170),
        shape(ids[2], 500, 500),
      ];
      if (axis === "horizontal") {
        objects[1].geometry.width = 80;
        objects[2].geometry.width = 200;
      } else {
        objects[1].geometry.height = 80;
        objects[2].geometry.height = 200;
      }
      const commands = planDeterministicLayout({
        objects,
        request: {
          operation: "distribute",
          objectIds: [...ids].reverse(),
          axis,
        },
      });
      expect(commands).toHaveLength(1);
      const expected =
        axis === "horizontal" ? { x: 260, y: 170 } : { x: 170, y: 240 };
      expect(commands[0]).toEqual({
        type: "object.move",
        payload: { objectId: ids[1], ...expected },
      });
      const firstEnd = axis === "horizontal" ? 100 : 60;
      const middleStart = axis === "horizontal" ? expected.x : expected.y;
      expect(middleStart - firstEnd).toBe(500 - middleStart - 80);
    },
  );
  it("aligns targets using server-computed coordinates", () => {
    const objects = [shape(ids[0], 20, 10), shape(ids[1], 80, 100)];
    expect(
      planDeterministicLayout({
        objects,
        request: {
          operation: "align",
          objectIds: ids.slice(0, 2),
          alignment: "left",
        },
      }),
    ).toEqual([
      {
        type: "object.move",
        payload: { objectId: ids[1], x: 20, y: 100 },
      },
    ]);
  });

  it("normalizes spacing in stable geometric order", () => {
    const objects = [
      shape(ids[2], 500, 0),
      shape(ids[0], 0, 0),
      shape(ids[1], 250, 0),
    ];
    expect(
      planDeterministicLayout({
        objects,
        request: {
          operation: "normalize_spacing",
          objectIds: [...ids],
          axis: "horizontal",
          spacing: 24,
        },
      }),
    ).toEqual([
      {
        type: "object.move",
        payload: { objectId: ids[1], x: 124, y: 0 },
      },
      {
        type: "object.move",
        payload: { objectId: ids[2], x: 248, y: 0 },
      },
    ]);
  });

  it("straightens and spaces targets in one deterministic operation", () => {
    const objects = [
      shape(ids[0], 0, 0),
      shape(ids[1], 260, 80),
      shape(ids[2], 520, 20),
    ];
    expect(
      planDeterministicLayout({
        objects,
        request: {
          operation: "align_and_space",
          objectIds: [...ids],
          axis: "horizontal",
          spacing: 24,
        },
      }),
    ).toEqual([
      {
        type: "object.move",
        payload: { objectId: ids[0], x: 0, y: 100 / 3 },
      },
      {
        type: "object.move",
        payload: { objectId: ids[1], x: 124, y: 100 / 3 },
      },
      {
        type: "object.move",
        payload: { objectId: ids[2], x: 248, y: 100 / 3 },
      },
    ]);
  });

  it("rejects missing targets instead of inventing geometry", () => {
    expect(() =>
      planDeterministicLayout({
        objects: [shape(ids[0], 0, 0)],
        request: {
          operation: "align",
          objectIds: [ids[0], ids[1]],
          alignment: "top",
        },
      }),
    ).toThrowError(DeterministicLayoutError);
  });
});
