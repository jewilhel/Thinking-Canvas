// @vitest-environment node

import { beforeEach, expect, it, vi } from "vitest";
import {
  createProductCanvasDocument,
  putCanvasObjectV2,
  listCanvasObjectsV2,
} from "@/canvas/canvas-document";
import {
  bytesToPostgresBytea,
  encodeCanvasState,
} from "@/collaboration/canvas-document";
import { DEFAULT_LIVE_SETTINGS } from "./live-protocol";
const mock = vi.hoisted(() => ({ client: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ createClient: mock.client }));
import { loadSessionInstructions } from "./load-session-instructions";
const canvasId = "00000000-0000-4000-8000-000000000001",
  id = "00000000-0000-4000-8000-000000000002";
beforeEach(() => vi.resetAllMocks());
function database(rows: Array<{ sequence: number; update_data: string }>) {
  const pages: number[] = [];
  mock.client.mockResolvedValue({
    from: (table: string) => {
      let after = 0,
        before = Infinity,
        size = 500;
      const q = {
        select: () => q,
        eq: () => q,
        gt: (_key: string, value: number) => {
          after = value;
          return q;
        },
        lte: (_key: string, value: number) => {
          before = value;
          return q;
        },
        order: () => q,
        limit: (value: number) => {
          size = value;
          return q;
        },
        maybeSingle: async () => ({
          data: table === "canvas_snapshots" ? null : rows.at(-1),
          error: null,
        }),
        then: (resolve: (value: unknown) => unknown) => {
          pages.push(after);
          return Promise.resolve({
            data: rows
              .filter((r) => r.sequence > after && r.sequence <= before)
              .slice(0, size),
            error: null,
          }).then(resolve);
        },
      };
      return q;
    },
  });
  return pages;
}
it("loads beyond the first page and preserves full sticky text in composed sources", async () => {
  const doc = createProductCanvasDocument(canvasId);
  putCanvasObjectV2(doc, {
    schemaVersion: 2,
    id,
    canvasId,
    createdBy: id,
    createdAt: "2026-10-21T00:00:00.000Z",
    updatedAt: "2026-10-21T00:00:00.000Z",
    type: "shape",
    shape: "rectangle",
    text: "Agent Script\nAsk one question, then finish after satisfaction.",
    geometry: { x: 0, y: 0, width: 180, height: 100, rotation: 0 },
    style: {
      fill: "#ffffff",
      outline: "#334155",
      outlineWidth: 2,
      fontFamily: "Inter",
      fontSize: 16,
    },
  });
  const offscreenId = "00000000-0000-4000-8000-000000000003";
  const original = listCanvasObjectsV2(doc).find((object) => object.id === id)!;
  putCanvasObjectV2(doc, {
    ...original,
    id: offscreenId,
    type: "shape",
    shape: "rectangle",
    text: "Agent Script\nBegin a gratitude session.",
    geometry: { x: 500, y: 0, width: 180, height: 100, rotation: 0 },
  });
  const update_data = bytesToPostgresBytea(encodeCanvasState(doc));
  doc.destroy();
  const pages = database(
    Array.from({ length: 501 }, (_, i) => ({ sequence: i + 1, update_data })),
  );
  const state = await loadSessionInstructions(
    canvasId,
    DEFAULT_LIVE_SETTINGS,
    { x: 0, y: 0, width: 200, height: 150, sceneId: null },
    3,
  );
  expect(state.view).toMatchObject({
    revision: 3,
    sourceSequence: 501,
    fullyVisibleNoteIds: [id],
    complete: true,
  });
  expect(pages).toEqual([0, 500]);
  expect(state.sequence).toBe(501);
  expect(state.references).toContainEqual({
    id,
    type: "shape",
    text: "Agent Script\nAsk one question, then finish after satisfaction.",
  });
  expect(state.references).toHaveLength(1);
  expect(state.referencesComplete).toBe(true);
  const next = await loadSessionInstructions(
    canvasId,
    DEFAULT_LIVE_SETTINGS,
    { x: 500, y: 0, width: 200, height: 150, sceneId: null },
    4,
  );
  expect(next.references).toEqual([
    {
      id: offscreenId,
      type: "shape",
      text: "Agent Script\nBegin a gratitude session.",
    },
  ]);
  expect(next.referencesComplete).toBe(true);
  expect(state.instructions).toBe(DEFAULT_LIVE_SETTINGS.instructions);
});
it("refuses a gapped source instead of presenting it as a complete note", async () => {
  database([{ sequence: 2, update_data: "\\x0000" }]);
  await expect(
    loadSessionInstructions(canvasId, DEFAULT_LIVE_SETTINGS),
  ).rejects.toThrow("incomplete");
});
