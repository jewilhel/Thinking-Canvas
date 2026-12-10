import { expect, it } from "vitest";
import {
  instructionReferences,
  scopeInstructionReferences,
  sessionInstructionsSchema,
} from "./session-instructions";
import { supervisorSignatureInput } from "./previous-conversation";
import { buildLiveSession, DEFAULT_LIVE_SETTINGS } from "./live-protocol";
const id = "00000000-0000-4000-8000-000000000001";
it("omits whole oversized sources and explicitly marks missing context", () => {
  const result = instructionReferences([
    { id, type: "text", text: "a".repeat(3001) },
    { id, type: "text", text: "Read this whole source" },
  ]);
  expect(result.references.map((r) => r.text)).toEqual([
    "Read this whole source",
  ]);
  expect(result.referencesComplete).toBe(false);
  const many = instructionReferences(
    Array.from({ length: 50 }, () => ({ id, type: "text", text: "reference" })),
  );
  expect(many.references).toHaveLength(40);
  expect(many.referencesComplete).toBe(false);
});
it("binds settings and full reference text into supervisor authentication", () => {
  const state = sessionInstructionsSchema.parse({
    greeting: DEFAULT_LIVE_SETTINGS.greeting,
    instructions: DEFAULT_LIVE_SETTINGS.instructions,
    goodbye: DEFAULT_LIVE_SETTINGS.goodbye,
    references: [],
    referencesComplete: true,
    sequence: 12,
  });
  expect(supervisorSignatureInput(id)).toBe(`voice-supervisor:${id}`);
  const signed = supervisorSignatureInput(id, undefined, state);
  expect(
    supervisorSignatureInput(id, undefined, {
      ...state,
      instructions: "changed",
    }),
  ).not.toBe(signed);
  expect(
    supervisorSignatureInput(id, undefined, {
      ...state,
      references: [{ id, type: "text", text: "changed source" }],
    }),
  ).not.toBe(signed);
  expect(
    JSON.stringify(
      buildLiveSession(DEFAULT_LIVE_SETTINGS, undefined, state).input,
    ),
  ).toContain("sequence");
});

it("keeps duplicate offscreen script text out of the initial voice context and retires old-scene references", () => {
  const other = "00000000-0000-4000-8000-000000000002";
  const state = {
    greeting: DEFAULT_LIVE_SETTINGS.greeting,
    instructions: DEFAULT_LIVE_SETTINGS.instructions,
    goodbye: DEFAULT_LIVE_SETTINGS.goodbye,
    references: [
      { id, type: "shape", text: "Agent Script\nAsk what meal they ate." },
      {
        id: other,
        type: "shape",
        text: "Agent Script\nAsk what they are grateful for.",
      },
    ],
    referencesComplete: true,
    sequence: 139,
    view: {
      frame: { x: 0, y: 0, width: 100, height: 100, sceneId: null },
      revision: 0,
      sourceSequence: 139,
      fullyVisibleNoteIds: [id],
      legacyNoteCandidateIds: [id],
      complete: true,
    },
  };
  const initial = buildLiveSession(DEFAULT_LIVE_SETTINGS, undefined, state);
  const wire = JSON.stringify(initial);
  expect(wire).toContain("Ask what meal they ate.");
  expect(wire).not.toContain("Ask what they are grateful for.");
  expect(initial.input?.[0].role).toBe("developer");
  const scoped = scopeInstructionReferences(state);
  expect(scoped.referencesComplete).toBe(true);
  const next = scopeInstructionReferences({
    ...scoped,
    view: { ...state.view, revision: 1, fullyVisibleNoteIds: [other] },
  });
  expect(next.references).toEqual([]);
  expect(next.referencesComplete).toBe(false);
  expect(
    scopeInstructionReferences({ ...scoped, view: null }).references,
  ).toEqual([]);
  expect(
    scopeInstructionReferences({
      ...scoped,
      view: { ...state.view, sourceSequence: 140 },
    }).references,
  ).toEqual([]);
});
it("preserves ordinary source context for legacy callers without a viewport and keeps normal lookup capability", () => {
  const state = {
    greeting: "",
    instructions: "Follow named note",
    goodbye: "",
    sequence: 1,
    references: [
      { id, type: "shape", text: "Offscreen explicitly named source" },
    ],
    referencesComplete: true,
  };
  expect(scopeInstructionReferences(state)).toEqual(state);
  expect(
    buildLiveSession(DEFAULT_LIVE_SETTINGS, undefined, state).instructions,
  ).toContain("ordinary canvas lookups");
});
