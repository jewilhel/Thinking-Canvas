import type { AiToolCall } from "./collaborator-contract";

/** A voice clarification defers all other requested effects until the participant answers. */
export function executableToolCalls(calls: AiToolCall[], voice: boolean) {
  const clarification = voice
    ? calls.find((call) => call.toolName === "ask_voice_clarification")
    : undefined;
  return clarification ? [clarification] : calls;
}

/** Only verified effects may suppress narration; partial/no-op undo stays audible. */
export function visibleVoiceSuccess(input: {
  voice: boolean;
  spokenConfirmationRequired?: boolean;
  clarification: boolean;
  ending: boolean;
  toolNames: string[];
  navigationActions: string[];
  appliedStyleCommandTypes: string[][];
  trustedEditor: boolean;
  successfulUndo: boolean;
}) {
  return (
    input.voice &&
    input.spokenConfirmationRequired === false &&
    !input.clarification &&
    !input.ending &&
    input.toolNames.length > 0 &&
    input.toolNames.every((name) => {
      if (name === "navigate_canvas")
        return (
          input.navigationActions.length > 0 &&
          input.navigationActions.every((action) => action === "select")
        );
      if (name === "undo_last_ai_change") return input.successfulUndo;
      if (name === "stage_canvas_changes")
        return (
          input.trustedEditor &&
          input.appliedStyleCommandTypes.length > 0 &&
          input.appliedStyleCommandTypes.every(
            (types) =>
              types.length > 0 &&
              types.every(
                (type) => type === "object.style" || type === "object.rotate",
              ),
          )
        );
      return false;
    })
  );
}
