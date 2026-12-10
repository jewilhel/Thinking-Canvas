import { canvasColorPairs } from "@/components/canvas/canvas-colors";
import { freshParticipantUtterances } from "./live-delegation-contract";

/** Recognize only complete literal palette requests in fresh participant captions.
 * This supplies reference syntax, never action authority or permission to mutate.
 */
export function explicitPaletteReference(context: unknown) {
  if (!context || typeof context !== "object") return;
  const c = context as Parameters<typeof freshParticipantUtterances>[0] & {
    pendingClarification?: unknown;
    startupInstructionRequest?: unknown;
    instructionContinuationRequest?: unknown;
  };
  if (
    c.pendingClarification ||
    c.startupInstructionRequest ||
    c.instructionContinuationRequest
  )
    return;
  const utterances = freshParticipantUtterances(c);
  if (utterances.length !== 1) return;
  const text = utterances[0]
    .trim()
    .toLowerCase()
    .replace(/[.!?]+$/, "")
    .replace(/\s+/g, " ");
  for (const color of canvasColorPairs) {
    const shades = [color.name.toLowerCase()];
    if (shades[0].startsWith("light "))
      shades.push(shades[0].replace("light ", "pale "));
    for (const shade of shades)
      for (const [pronoun, kind] of [
        ["it", "singular"],
        ["that note", "singular"],
        ["that object", "singular"],
        ["them", "plural"],
        ["those notes", "plural"],
        ["those objects", "plural"],
      ] as const)
        for (const verb of ["make", "turn"])
          for (const prefix of [
            "",
            "please ",
            "can you ",
            "could you ",
            "would you ",
            "can you please ",
            "could you please ",
            "would you please ",
          ])
            for (const suffix of ["", " please"])
              if (
                text === `${prefix}${verb} ${pronoun} ${shade}${suffix}` ||
                text === `${prefix}${verb} ${pronoun} to ${shade}${suffix}`
              )
                return { kind, color: color.name };
  }
}
