import type { SessionInstructions } from "./session-instructions";
import { liveVoiceNameSchema } from "./voice-names";
import {
  resolveVoice,
  type CustomVoice,
  type VoiceSelection,
} from "./custom-voices";
export class ScriptVoiceError extends Error {}
export type ScriptVoiceSelection = {
  voice: VoiceSelection;
  source: "script" | "settings";
};
/** Explicit metadata only: never interpret ordinary prose or quoted examples as configuration. */
export function selectScriptVoice(
  fallback: VoiceSelection,
  state?: SessionInstructions,
  voices: CustomVoice[] = [],
): ScriptVoiceSelection {
  const base = { voice: fallback, source: "settings" as const };
  const view = state?.view;
  if (!state || !view || view.sourceSequence !== state.sequence) return base;
  const eligible = new Set(view.fullyVisibleNoteIds);
  const choices = new Set<VoiceSelection>();
  for (const reference of state.references) {
    if (reference.type !== "shape" || !eligible.has(reference.id)) continue;
    const lines = reference.text.split(/\r?\n/);
    const title = lines
      .find((line) => line.trim())
      ?.trim()
      .replace(/^#{1,6}\s+/, "");
    if (!title || !/^agent\s+script(?:\s*[:—–-]\s*.+)?$/i.test(title)) continue;
    let fence: string | undefined;
    for (const line of lines.slice(
      lines.findIndex((line) => line.trim()) + 1,
    )) {
      const trimmed = line.trim();
      const boundary = /^(\x60{3,}|~{3,})/.exec(trimmed)?.[1][0];
      if (boundary) {
        fence = fence === boundary ? undefined : (fence ?? boundary);
        continue;
      }
      if (fence) continue;
      const match = /^(?:voice|use\s+voice)\s*[:=]\s*(.*?)\s*$/i.exec(trimmed);
      if (!match) continue;
      if (!view.complete || !state.referencesComplete)
        throw new ScriptVoiceError(
          "The visible Agent Script context is incomplete. Make the script fully visible and readable before choosing its voice.",
        );
      const selected = liveVoiceNameSchema.safeParse(
        match[1].trim().toLowerCase(),
      );
      if (selected.success) choices.add(selected.data);
      else {
        try {
          choices.add(resolveVoice(match[1], voices).voice);
        } catch {
          throw new ScriptVoiceError(
            "Unknown voice in Agent Script. Choose a built-in voice or a ready saved voice from your own library.",
          );
        }
      }
    }
  }
  if (choices.size > 1)
    throw new ScriptVoiceError(
      "The visible Agent Scripts request different voices. Show only the intended script or give them the same Voice setting, then start again.",
    );
  const voice = [...choices][0];
  return voice ? { voice, source: "script" } : base;
}
