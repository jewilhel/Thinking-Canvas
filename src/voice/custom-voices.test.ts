import { expect, it } from "vitest";
import {
  resolveVoice,
  createCustomVoiceSchema,
  type CustomVoice,
} from "./custom-voices";
import { liveVoiceNameSchema } from "./voice-names";
import { selectScriptVoice } from "./script-voice";
import { buildLiveSession, DEFAULT_LIVE_SETTINGS } from "./live-protocol";
import type { SessionInstructions } from "./session-instructions";
const id = "e1000000-0000-4000-8000-000000000001";
const voice: CustomVoice = {
  id,
  name: "Calm Coach",
  description: "A calm adult voice with a clear, gentle delivery.",
  status: "ready",
  providerVoiceId: "voice_test_owned",
};
const state: SessionInstructions = {
  greeting: "Read script",
  instructions: "Converse",
  goodbye: "Bye",
  sequence: 1,
  referencesComplete: true,
  references: [{ id, type: "shape", text: "Agent Script\nVoice: calm coach" }],
  view: {
    frame: { x: 0, y: 0, width: 100, height: 100, sceneId: null },
    revision: 1,
    sourceSequence: 1,
    fullyVisibleNoteIds: [id],
    legacyNoteCandidateIds: [],
    complete: true,
  },
};
it("all additional built-in API names work as settings and script overrides", () => {
  for (const name of [
    "nuri",
    "juni",
    "flitz",
    "brise",
    "sillage",
    "nira",
    "harema",
    "shida",
    "noeul",
  ]) {
    expect(liveVoiceNameSchema.parse(name)).toBe(name);
    const snapshot = {
      ...state,
      references: [
        { id, type: "shape" as const, text: `Agent Script\nVoice: ${name}` },
      ],
    };
    expect(selectScriptVoice("marin", snapshot).voice).toBe(name);
  }
});
it("resolves a named owned custom voice to the actual startup audio ID", () => {
  expect(selectScriptVoice("marin", state, [voice])).toEqual({
    voice: `custom:${id}`,
    source: "script",
  });
  const session = buildLiveSession(DEFAULT_LIVE_SETTINGS, null, state, [voice]);
  expect(session.audio?.output?.voice).toEqual({ id: "voice_test_owned" });
  expect(session.instructions).toContain(voice.description);
  expect(session.store).toBe(false);
});
it("does not accept an arbitrary provider ID, an unavailable voice, or an offscreen script override", () => {
  expect(() => resolveVoice("voice_forged", [voice])).toThrow();
  expect(() => resolveVoice(`custom:${id}`, [])).toThrow();
  expect(() =>
    resolveVoice(`custom:${id}`, [{ ...voice, status: "unknown" }]),
  ).toThrow();
  expect(() => selectScriptVoice("marin", state, [])).toThrow("Unknown voice");
  expect(
    selectScriptVoice(
      "marin",
      { ...state, view: { ...state.view!, fullyVisibleNoteIds: [] } },
      [voice],
    ),
  ).toEqual({ voice: "marin", source: "settings" });
});
it("rejects creation aliases colliding with built-ins, injected fields and excessive descriptions", () => {
  const request = {
    requestId: id,
    name: "Calm Coach",
    description: voice.description,
  };
  expect(createCustomVoiceSchema.safeParse(request).success).toBe(true);
  expect(
    createCustomVoiceSchema.safeParse({ ...request, name: "Marin" }).success,
  ).toBe(false);
  expect(
    createCustomVoiceSchema.safeParse({ ...request, owner_id: id }).success,
  ).toBe(false);
  expect(
    createCustomVoiceSchema.safeParse({
      ...request,
      description: "x".repeat(2001),
    }).success,
  ).toBe(false);
});
