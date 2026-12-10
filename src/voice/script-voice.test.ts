import { expect, it } from "vitest";
import { selectScriptVoice } from "./script-voice";
import type { SessionInstructions } from "./session-instructions";
import { buildLiveSession, DEFAULT_LIVE_SETTINGS } from "./live-protocol";
const a = "00000000-0000-4000-8000-000000000001",
  b = "00000000-0000-4000-8000-000000000002";
function state(text = "Agent Script\nVoice: Cedar"): SessionInstructions {
  return {
    greeting: "Follow visible notes",
    instructions: "Converse",
    goodbye: "Bye",
    sequence: 12,
    references: [{ id: a, type: "shape", text }],
    referencesComplete: true,
    view: {
      frame: { x: 0, y: 0, width: 100, height: 100, sceneId: null },
      revision: 1,
      sourceSequence: 12,
      fullyVisibleNoteIds: [a],
      legacyNoteCandidateIds: [a],
      complete: true,
    },
  };
}
it("sets the actual startup audio voice without changing the saved setting", () => {
  const settings = { ...DEFAULT_LIVE_SETTINGS };
  const selected = selectScriptVoice(
    settings.voice,
    state("Agent Script: Gratitude\n  vOiCe : CeDaR  \nAsk one question."),
  );
  expect(selected).toEqual({ voice: "cedar", source: "script" });
  expect(
    buildLiveSession(settings, undefined, state()).audio?.output?.voice,
  ).toBe("cedar");
  expect(settings.voice).toBe("marin");
  expect(
    selectScriptVoice("marin", state("Agent Script\nUse voice = ASH")),
  ).toEqual({ voice: "ash", source: "script" });
});
it("falls back for absent headers, ordinary data, quoted examples and offscreen scripts", () => {
  for (const text of [
    "Agent Script\nHave a conversation.",
    "Session Notes\nVoice: Cedar",
    "Agent Script\n> Voice: Cedar",
    "Agent Script\n```text\nVoice: Cedar\n```",
    "Agent Script\nFor example say Voice: Cedar.",
  ])
    expect(selectScriptVoice("marin", state(text))).toEqual({
      voice: "marin",
      source: "settings",
    });
  const offscreen = state();
  offscreen.view!.fullyVisibleNoteIds = [];
  expect(selectScriptVoice("marin", offscreen).source).toBe("settings");
  const stale = state();
  stale.view!.sourceSequence = 13;
  expect(selectScriptVoice("marin", stale).source).toBe("settings");
  expect(selectScriptVoice("marin").source).toBe("settings");
});
it("rejects conflicting, unsupported and incomplete configuration before voice creation", () => {
  expect(() =>
    selectScriptVoice("marin", state("Agent Script\nVoice: Unknown")),
  ).toThrow("Unknown voice");
  const conflicting = state();
  conflicting.references.push({
    id: b,
    type: "shape",
    text: "Agent Script\nVoice: Ash",
  });
  conflicting.view!.fullyVisibleNoteIds.push(b);
  expect(() => selectScriptVoice("marin", conflicting)).toThrow(
    "different voices",
  );
  const incomplete = state();
  incomplete.referencesComplete = false;
  expect(() => selectScriptVoice("marin", incomplete)).toThrow("incomplete");
  const agreeing = state("Agent Script\nVoice: Cedar\nVoice: cedar");
  expect(selectScriptVoice("marin", agreeing).voice).toBe("cedar");
});
