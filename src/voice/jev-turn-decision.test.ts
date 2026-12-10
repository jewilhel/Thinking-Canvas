import { expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { composeJevTurn, jevTurnQuestions } from "./jev-turn-decision";
import type { JevAnswer } from "@/ai/jev-adapter";
function answers(overrides: Record<string, number> = {}) {
  return Object.fromEntries(
    Object.keys(jevTurnQuestions).map((id) => [
      id,
      {
        type: "noul",
        noul: overrides[id] ?? (id === "ending" || id === "farewell" ? 1 : 0),
      },
    ]),
  ) as Record<string, JevAnswer>;
}
it("separates ending intent from current save/work requirements", () => {
  expect(composeJevTurn(answers())).toEqual({ end: true, canvasAction: false });
  expect(composeJevTurn(answers({ finalSave: 1 }))).toEqual({
    end: false,
    canvasAction: false,
  });
  expect(composeJevTurn(answers({ canvas: 1 }))).toEqual({
    end: false,
    canvasAction: true,
  });
  expect(composeJevTurn(answers({ resumed: 1 }))).toEqual({
    end: false,
    canvasAction: false,
  });
});
it("uncertainty and missing answers cannot close a session", () => {
  expect(composeJevTurn(answers({ ending: 0.5 }))).toBeNull();
  const missing = answers();
  delete missing.farewell;
  expect(composeJevTurn(missing)).toBeNull();
});

it("routes confident current canvas work despite uncertainty in unused ending branches", () => {
  expect(
    composeJevTurn(
      answers({
        canvas: 0.95,
        ending: 0.5,
        farewell: 0.5,
        resumed: 0.5,
        finalSave: 0.5,
      }),
    ),
  ).toEqual({ end: false, canvasAction: true });
  expect(composeJevTurn(answers({ canvas: 0.94 }))).toBeNull();
  expect(composeJevTurn(answers({ canvas: 0, ending: 0.5 }))).toBeNull();
});
