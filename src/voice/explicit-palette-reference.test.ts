import { expect, it } from "vitest";
import { explicitPaletteReference } from "./explicit-palette-reference";
function context(text: string) {
  return {
    previouslyHandledThroughMs: 0,
    fragments: [{ speaker: "user", text, startMs: 100, endMs: 900 }],
  };
}
it.each([
  ["Make it blue.", "singular", "Blue"],
  ["Could you please turn that note red?", "singular", "Red"],
  ["Make them pale green", "plural", "Light green"],
  ["Please make those objects blue", "plural", "Blue"],
])("recognizes only literal reference syntax in %s", (text, kind, color) => {
  expect(explicitPaletteReference(context(text))).toEqual({ kind, color });
});
it.each([
  'Say "make it blue"',
  '"Make it blue"',
  "Do not make it blue",
  "If I ask, make it blue",
  "Make Pine blue",
  "Make it blue and delete it",
  "Make it blue except the outline",
  "Make it blue or red",
  "Make it blue, never mind",
  "Would it be good to make it blue?",
  "Make it transparent",
])(
  "leaves nonliteral or unsupported request to semantic handling: %s",
  (text) => {
    expect(explicitPaletteReference(context(text))).toBeUndefined();
  },
);
it("ignores assistant speech, old commands, scripts and pending clarification", () => {
  const c = context("Make it blue");
  expect(
    explicitPaletteReference({ ...c, previouslyHandledThroughMs: 1000 }),
  ).toBeUndefined();
  expect(
    explicitPaletteReference({
      ...c,
      fragments: c.fragments.map((f) => ({ ...f, speaker: "assistant" })),
    }),
  ).toBeUndefined();
  for (const field of [
    "pendingClarification",
    "startupInstructionRequest",
    "instructionContinuationRequest",
  ])
    expect(explicitPaletteReference({ ...c, [field]: true })).toBeUndefined();
});
