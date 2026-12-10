import "server-only";
import { noul } from "@/ai/decision-contract";
import { DecisionsAdapter } from "@/ai/decisions-adapter";
import type { DecisionAnswer } from "@/ai/decisions-adapter";
import type { LiveTurnDecision } from "./live-ending-observer";

export const decisionTurnQuestions = {
  ending: noul(
    "Does the participant currently want to leave the conversation?",
    {
      true: "A current parting or stop request remains in effect, including after failed or abandoned work.",
      false:
        "No current leave request, quoted/hypothetical goodbye, or later substantive work resumes the conversation.",
    },
  ),
  farewell: noul(
    "Has the assistant delivered a closing farewell for the current ending exchange?",
    {
      true: "Assistant said goodbye, talk soon, or an equivalent parting. A later reassurance or participant acknowledgment does not erase it.",
      false:
        "No assistant closing farewell, or it belongs only to an earlier exchange before renewed work.",
    },
  ),
  canvas: noul(
    "Does the latest substantive participant request still need canvas action or inspection?",
    {
      true: "The latest participant wording directly requests canvas work, inspection, selection, color/style change, undo or a document save, and has no matching completedTasks receipt. Short imperatives such as Make blue are requests even when their target is unspecified; the executor resolves arguments separately. A brief thanks does not cancel it.",
      false:
        "Work has a matching completedTasks receipt, was explicitly abandoned, or is only quoted, historical, hypothetical, or conversational.",
    },
  ),
  resumed: noul(
    "Has the participant requested substantive work or resumed a topic after their latest leave request?",
    {
      true: "Participant asks another question, continues a topic, or requests more work after saying they want to leave.",
      false:
        "No resumed work. Bye, thanks, soon, and other closing acknowledgments are not substantive work.",
    },
  ),
  finalSave: noul(
    "Is ending currently conditional on a final save that is still unverified?",
    {
      true: "Participant requires saving before departure and no matching completedTasks receipt exists. An assistant claim alone is insufficient.",
      false:
        "No final-save condition, the save has a matching completedTasks receipt, or a later explicit leave abandons it after failure.",
    },
  ),
};
export async function decideTurn(
  adapter: DecisionsAdapter,
  context: string,
  signal?: AbortSignal,
  participantDataApproved = false,
): Promise<LiveTurnDecision | null> {
  const result = await adapter.decide({
    state: JSON.parse(context),
    questions: decisionTurnQuestions,
    dataClass: "participant",
    participantDataApproved,
    signal,
  });
  return composeDecisionTurn(result.answers);
}
export function composeDecisionTurn(
  answers: Record<string, DecisionAnswer>,
): LiveTurnDecision | null {
  const values = Object.fromEntries(
    Object.entries(answers).map(([id, answer]) => [
      id,
      answer.type === "noul" ? answer.noul : NaN,
    ]),
  );
  // A confident route to Canvas AI does not depend on unused ending judgments.
  // Routing alone cannot mutate or close the session; the canonical executor resolves intent/arguments.
  if (
    Object.keys(decisionTurnQuestions).some(
      (id) => !Number.isFinite(values[id]),
    )
  )
    return null;
  if (values.canvas >= 0.95) return { canvasAction: true, end: false };
  // Uncertain canvas intent or required ending judgments retain full fallback.
  if (
    Object.keys(decisionTurnQuestions).some(
      (id) => !Number.isFinite(values[id]),
    ) ||
    Object.values(values).some((value) => value > 0.05 && value < 0.95)
  )
    return null;
  const canvasAction = values.canvas >= 0.95;
  return {
    canvasAction,
    end:
      values.ending >= 0.95 &&
      values.farewell >= 0.95 &&
      values.resumed <= 0.05 &&
      values.finalSave <= 0.05 &&
      !canvasAction,
  };
}
