import { expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { composeDecisionTurn, decisionTurnQuestions } from "./decisions-turn";
import type { DecisionAnswer } from "@/ai/decisions-adapter";
function answers(overrides: Record<string, number> = {}) {
  return Object.fromEntries(
    Object.keys(decisionTurnQuestions).map((id) => [
      id,
      {
        type: "noul",
        noul: overrides[id] ?? (id === "ending" || id === "farewell" ? 1 : 0),
      },
    ]),
  ) as Record<string, DecisionAnswer>;
}
it("separates ending intent from current save/work requirements", () => {
  expect(composeDecisionTurn(answers())).toEqual({
    end: true,
    canvasAction: false,
  });
  expect(composeDecisionTurn(answers({ finalSave: 1 }))).toEqual({
    end: false,
    canvasAction: false,
  });
  expect(composeDecisionTurn(answers({ canvas: 1 }))).toEqual({
    end: false,
    canvasAction: true,
  });
  expect(composeDecisionTurn(answers({ resumed: 1 }))).toEqual({
    end: false,
    canvasAction: false,
  });
});
it("uncertainty and missing answers cannot close a session", () => {
  expect(composeDecisionTurn(answers({ ending: 0.5 }))).toBeNull();
  const missing = answers();
  delete missing.farewell;
  expect(composeDecisionTurn(missing)).toBeNull();
});

it("routes confident current canvas work despite uncertainty in unused ending branches", () => {
  expect(
    composeDecisionTurn(
      answers({
        canvas: 0.95,
        ending: 0.5,
        farewell: 0.5,
        resumed: 0.5,
        finalSave: 0.5,
      }),
    ),
  ).toEqual({ end: false, canvasAction: true });
  expect(composeDecisionTurn(answers({ canvas: 0.94 }))).toBeNull();
  expect(composeDecisionTurn(answers({ canvas: 0, ending: 0.5 }))).toBeNull();
});
