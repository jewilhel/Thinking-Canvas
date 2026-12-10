import type { CSSProperties } from "react";
import type { CanvasObjectV2 } from "./canvas-document";

// Konva's default text leading. Keep the canvas and DOM editor on one contract.
export const CANVAS_TEXT_LINE_HEIGHT = 1;

export function inlineTextEditorLayout(
  object: Extract<CanvasObjectV2, { type: "shape" | "text" }>,
  viewport: { x: number; y: number; scale: number },
  measuredHeight: number | null,
  draft: string,
): CSSProperties {
  const inset = object.type === "shape" ? 12 : 0;
  const width = Math.max(1, object.geometry.width - inset * 2);
  const maxHeight = Math.max(1, object.geometry.height - inset * 2);
  const lineHeight = object.style.fontSize * CANVAS_TEXT_LINE_HEIGHT;
  const height = Math.min(
    maxHeight,
    measuredHeight ??
      Math.max(lineHeight, draft.split("\n").length * lineHeight),
  );
  const freeSpace = Math.max(0, maxHeight - height);
  const alignment = object.style.verticalAlign ?? "middle";
  const offsetY =
    inset +
    (alignment === "top"
      ? 0
      : alignment === "bottom"
        ? freeSpace
        : freeSpace / 2);
  const radians = (object.geometry.rotation * Math.PI) / 180;
  return {
    left:
      viewport.x +
      (object.geometry.x +
        inset * Math.cos(radians) -
        offsetY * Math.sin(radians)) *
        viewport.scale,
    top:
      viewport.y +
      (object.geometry.y +
        inset * Math.sin(radians) +
        offsetY * Math.cos(radians)) *
        viewport.scale,
    width,
    height,
    // Lay out at the same world-space font size as Konva, then zoom the whole
    // editor. Scaling only fontSize changes browser metrics and wrapping.
    transform: `rotate(${object.geometry.rotation}deg) scale(${viewport.scale})`,
    transformOrigin: "top left",
    fontFamily: object.style.fontFamily,
    fontSize: object.style.fontSize,
    lineHeight: `${lineHeight}px`,
    fontWeight: object.style.fontWeight ?? "normal",
    letterSpacing: 0,
    color: object.style.textColor ?? "#18181b",
    textAlign:
      object.style.textAlign ?? (object.type === "shape" ? "center" : "left"),
    overflowY: "auto",
    // A scrollbar must not narrow the text area and rewrap long labels.
    scrollbarWidth: "none",
  };
}

/** Measure without shrinking the focused editor or disturbing its caret/scroll. */
export function measureInlineTextHeight(editor: HTMLTextAreaElement): number {
  const mirror = editor.cloneNode(false) as HTMLTextAreaElement;
  mirror.removeAttribute("id");
  mirror.removeAttribute("data-testid");
  mirror.removeAttribute("name");
  mirror.setAttribute("aria-hidden", "true");
  mirror.tabIndex = -1;
  mirror.value = editor.value;
  Object.assign(mirror.style, {
    position: "absolute",
    left: "0",
    top: "0",
    height: "0",
    minHeight: "0",
    maxHeight: "none",
    visibility: "hidden",
    pointerEvents: "none",
    overflow: "hidden",
    transform: "none",
  });
  const parent = editor.parentElement;
  if (!parent) return editor.scrollHeight;
  parent.appendChild(mirror);
  try {
    return mirror.scrollHeight;
  } finally {
    mirror.remove();
  }
}
