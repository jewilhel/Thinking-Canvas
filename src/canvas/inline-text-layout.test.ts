import { expect, it, vi } from "vitest";
import type { CanvasObjectV2 } from "./canvas-document";
import {
  inlineTextEditorLayout,
  measureInlineTextHeight,
} from "./inline-text-layout";
const object: Extract<CanvasObjectV2, { type: "text" }> = {
  schemaVersion: 2,
  id: "00000000-0000-4000-8000-000000000001",
  canvasId: "00000000-0000-4000-8000-000000000002",
  createdBy: "00000000-0000-4000-8000-000000000003",
  createdAt: "2026-10-21T00:00:00.000Z",
  updatedAt: "2026-10-21T00:00:00.000Z",
  type: "text",
  text: "A long wrapped label",
  geometry: { x: 100, y: 200, width: 176, height: 320, rotation: 0 },
  style: {
    fontFamily: "Inter, ui-sans-serif, system-ui, sans-serif",
    fontSize: 16,
    fontWeight: "bold",
    textAlign: "left",
    fill: null,
    outline: "#000",
    outlineWidth: 0,
  },
};
it("keeps font metrics and wrapping width invariant through zoom and centers the same text block", () => {
  for (const scale of [0.68, 1, 1.375, 2]) {
    const layout = inlineTextEditorLayout(
      object,
      { x: 20, y: 30, scale },
      64,
      object.text,
    );
    expect(layout).toMatchObject({
      fontSize: 16,
      lineHeight: "16px",
      fontWeight: "bold",
      width: 176,
      height: 64,
      transform: `rotate(0deg) scale(${scale})`,
      left: 20 + 100 * scale,
      top: 30 + (200 + 128) * scale,
    });
  }
});
it("uses the existing inset once for legacy shapes and no extra inset for first-class nested text", () => {
  const shape = {
    ...object,
    type: "shape" as const,
    shape: "rectangle" as const,
    geometry: { ...object.geometry, width: 200, height: 344 },
  };
  const nested = {
    ...object,
    parentId: shape.id,
    childRole: "shape-label" as const,
    geometry: { ...object.geometry, x: 112, y: 212 },
  };
  expect(
    inlineTextEditorLayout(shape, { x: 0, y: 0, scale: 1 }, 64, shape.text),
  ).toMatchObject({ left: 112, top: 340, width: 176, height: 64 });
  expect(
    inlineTextEditorLayout(nested, { x: 0, y: 0, scale: 1 }, 64, nested.text),
  ).toMatchObject({ left: 112, top: 340, width: 176, height: 64 });
});
it("caps the editing box at its object bounds while allowing overflow without narrowing the text", () => {
  const layout = inlineTextEditorLayout(
    object,
    { x: 0, y: 0, scale: 1 },
    1200,
    object.text,
  );
  expect(layout).toMatchObject({
    top: 200,
    height: 320,
    width: 176,
    overflowY: "auto",
    scrollbarWidth: "none",
  });
  const rotated = { ...object, geometry: { ...object.geometry, rotation: 90 } };
  const rotation = inlineTextEditorLayout(
    rotated,
    { x: 0, y: 0, scale: 2 },
    64,
    rotated.text,
  );
  expect(rotation.left).toBeCloseTo(-56);
  expect(rotation.top).toBeCloseTo(400);
  expect(rotation.transform).toBe("rotate(90deg) scale(2)");
});

it.each([
  ["top", 200],
  ["middle", 328],
  ["bottom", 456],
] as const)(
  "keeps %s-aligned edit text at the displayed block position",
  (verticalAlign, top) => {
    const aligned = { ...object, style: { ...object.style, verticalAlign } };
    expect(
      inlineTextEditorLayout(aligned, { x: 0, y: 0, scale: 1 }, 64, object.text)
        .top,
    ).toBe(top);
  },
);
it("measures without changing the focused editor height, scroll or selection", () => {
  const editor = document.createElement("textarea");
  editor.style.height = "160px";
  editor.value = "A long editable label";
  document.body.appendChild(editor);
  editor.focus();
  editor.setSelectionRange(3, 8);
  editor.scrollTop = 27;
  const clone = editor.cloneNode(false) as HTMLTextAreaElement;
  Object.defineProperty(clone, "scrollHeight", { value: 48 });
  vi.spyOn(editor, "cloneNode").mockReturnValueOnce(clone);
  expect(measureInlineTextHeight(editor)).toBe(48);
  expect(editor.style.height).toBe("160px");
  expect(editor.scrollTop).toBe(27);
  expect(editor.selectionStart).toBe(3);
  expect(editor.selectionEnd).toBe(8);
  expect(document.activeElement).toBe(editor);
  expect(clone.isConnected).toBe(false);
  editor.remove();
});
