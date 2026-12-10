import { expect, it } from "vitest";
import { fullyInside, instructionView } from "./canvas-view";
import { signInstructionView, verifyInstructionView } from "./view-broadcast";
import type { CanvasObjectV2 } from "@/canvas/canvas-document";
const frame = { x: 0, y: 0, width: 100, height: 100, sceneId: null };
const geometry = { x: 10, y: 10, width: 20, height: 20, rotation: 0 };
const note = (i: number, extra: Partial<CanvasObjectV2> = {}): CanvasObjectV2 =>
  ({
    schemaVersion: 2,
    id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
    canvasId: "00000000-0000-4000-8000-000000000001",
    createdBy: "00000000-0000-4000-8000-000000000002",
    createdAt: "2026-10-21T00:00:00.000Z",
    updatedAt: "2026-10-21T00:00:00.000Z",
    type: "shape",
    shape: "rectangle",
    purpose: "sticky-note",
    text: "A complete note",
    geometry,
    style: {
      fill: "#fff",
      outline: "#000",
      outlineWidth: 1,
      fontFamily: "Arial",
      fontSize: 16,
    },
    ...extra,
  }) as CanvasObjectV2;
it("requires all rotated corners, excluding slivers, offscreen and empty bounds", () => {
  expect(fullyInside(geometry, frame)).toBe(true);
  expect(fullyInside({ ...geometry, x: 90 }, frame)).toBe(false);
  expect(fullyInside({ ...geometry, x: -19 }, frame)).toBe(false);
  expect(fullyInside({ ...geometry, x: 0, rotation: 45 }, frame)).toBe(false);
  expect(fullyInside({ ...geometry, width: 0 }, frame)).toBe(false);
  expect(fullyInside({ ...geometry, x: 80, y: 80 }, frame)).toBe(true);
});
it("includes marked stickies and compatible legacy notes, not ordinary shapes or text", () => {
  const view = instructionView(
    [
      note(1),
      note(2, { purpose: undefined }),
      note(3, { purpose: "shape" }),
      note(4, { geometry: { ...geometry, x: 95 } }),
      note(5, { type: "text", purpose: undefined } as never),
    ],
    frame,
    3,
    7,
  );
  expect(view.fullyVisibleNoteIds).toEqual([note(1).id, note(2).id]);
  expect(view.legacyNoteCandidateIds).toEqual([note(2).id]);
  expect(view.complete).toBe(true);
});
it("marks excess eligible sources incomplete rather than pretending the subset is complete", () => {
  const view = instructionView(
    Array.from({ length: 41 }, (_, i) => note(i + 1)),
    frame,
    1,
    1,
  );
  expect(view.fullyVisibleNoteIds).toHaveLength(40);
  expect(view.complete).toBe(false);
});
it("authenticates the session, scene, frame, revision and eligible IDs", () => {
  const view = instructionView([note(1)], frame, 1, 2),
    id = note(2).id,
    key = "local-test-key";
  const payload = { view, signature: signInstructionView(key, id, view) };
  expect(verifyInstructionView(key, id, payload)).toEqual(view);
  expect(verifyInstructionView(key, note(3).id, payload)).toBeNull();
  expect(
    verifyInstructionView(key, id, {
      ...payload,
      view: { ...view, revision: 3 },
    }),
  ).toBeNull();
  expect(
    verifyInstructionView(key, id, {
      ...payload,
      view: { ...view, fullyVisibleNoteIds: [] },
    }),
  ).toBeNull();
});
