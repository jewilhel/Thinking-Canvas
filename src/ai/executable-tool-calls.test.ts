import { expect, it } from "vitest";
import {
  executableToolCalls,
  visibleVoiceSuccess,
} from "./executable-tool-calls";

it("defers every mutation when a voice turn asks for clarification", () => {
  const calls = [
    { callKey: "edit", toolName: "execute_canvas_commands", arguments: {} },
    {
      callKey: "ask",
      toolName: "ask_voice_clarification",
      arguments: { question: "Which of the two notes?" },
    },
  ];
  expect(executableToolCalls(calls, true)).toEqual([calls[1]]);
  expect(executableToolCalls(calls, false)).toEqual(calls);
});

it("requires verified visible effects and honors requested speech, partial undo and saves", () => {
  const base = {
    voice: true,
    spokenConfirmationRequired: false,
    clarification: false,
    ending: false,
    toolNames: ["navigate_canvas"],
    navigationActions: ["select"],
    appliedStyleCommandTypes: [["object.style"]],
    trustedEditor: true,
    successfulUndo: true,
  };
  expect(visibleVoiceSuccess(base)).toBe(true);
  expect(
    visibleVoiceSuccess({ ...base, toolNames: ["stage_canvas_changes"] }),
  ).toBe(true);
  expect(
    visibleVoiceSuccess({
      ...base,
      toolNames: ["stage_canvas_changes"],
      appliedStyleCommandTypes: [["object.rotate"]],
    }),
  ).toBe(true);
  expect(
    visibleVoiceSuccess({
      ...base,
      toolNames: ["stage_canvas_changes"],
      appliedStyleCommandTypes: [],
    }),
  ).toBe(false);
  expect(
    visibleVoiceSuccess({
      ...base,
      toolNames: ["stage_canvas_changes"],
      appliedStyleCommandTypes: [["object.rotate"]],
      spokenConfirmationRequired: true,
    }),
  ).toBe(false);
  expect(
    visibleVoiceSuccess({ ...base, toolNames: ["undo_last_ai_change"] }),
  ).toBe(true);
  expect(
    visibleVoiceSuccess({ ...base, spokenConfirmationRequired: true }),
  ).toBe(false);
  expect(
    visibleVoiceSuccess({ ...base, spokenConfirmationRequired: undefined }),
  ).toBe(false);
  expect(
    visibleVoiceSuccess({
      ...base,
      toolNames: ["undo_last_ai_change"],
      successfulUndo: false,
    }),
  ).toBe(false);
  expect(
    visibleVoiceSuccess({
      ...base,
      toolNames: ["stage_canvas_changes"],
      appliedStyleCommandTypes: [["object.style", "object.delete"]],
    }),
  ).toBe(false);
  expect(
    visibleVoiceSuccess({
      ...base,
      toolNames: ["stage_canvas_changes"],
      trustedEditor: false,
    }),
  ).toBe(false);
  expect(
    visibleVoiceSuccess({
      ...base,
      toolNames: ["navigate_canvas", "create_conversation_document"],
    }),
  ).toBe(false);
  expect(visibleVoiceSuccess({ ...base, clarification: true })).toBe(false);
  expect(visibleVoiceSuccess({ ...base, ending: true })).toBe(false);
});
