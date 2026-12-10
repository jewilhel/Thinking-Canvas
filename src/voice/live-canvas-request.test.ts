import { describe, expect, it } from "vitest";
import {
  liveCanvasRequestSchema,
  freshParticipantFragmentIndexes,
  freshParticipantUtterances,
  voiceConversationInstruction,
  VOICE_CONVERSATION_MARKER,
  LIVE_CONVERSATION_MAX_CHARACTERS,
  VOICE_REQUEST_MAX_BYTES,
} from "./live-delegation-contract";
import { AI_PROJECTION_MAX_SERIALIZED_BYTES } from "@/ai/collaborator-contract";
import { liveDelegationSignature } from "./live-delegation-signature";

describe("bounded spoken canvas requests", () => {
  it("joins fresh caption deltas literally while preserving speaker and pause boundaries", () => {
    const context = {
      previouslyHandledThroughMs: 100,
      fragments: [
        { speaker: "user", text: "Old request", startMs: 0, endMs: 100 },
        { speaker: "user", text: "Make", startMs: 200, endMs: 300 },
        { speaker: "user", text: " Pine", startMs: 300, endMs: 400 },
        { speaker: "user", text: " blue", startMs: 400, endMs: 500 },
        { speaker: "assistant", text: "Okay", startMs: 500, endMs: 600 },
        { speaker: "user", text: "Undo that", startMs: 700, endMs: 800 },
        { speaker: "user", text: "New request", startMs: 6000, endMs: 6100 },
      ],
    };
    expect(freshParticipantUtterances(context)).toEqual([
      "Make Pine blue",
      "Undo that",
      "New request",
    ]);
    expect(
      freshParticipantUtterances({
        fragments: [
          { speaker: "user", text: "yes " },
          { speaker: "user", text: "yes" },
        ],
      }),
    ).toEqual(["yes ", "yes"]);
  });
  it("accepts bounded conversation wording without requiring command syntax", () => {
    const text = JSON.stringify({
      fragments: [
        {
          speaker: "user",
          text: "Well, can you, um, tell me what shapes are here?",
        },
      ],
    });
    expect(
      liveCanvasRequestSchema.parse({ kind: "conversation", text }),
    ).toEqual({ kind: "conversation", text });
    expect(() =>
      liveCanvasRequestSchema.parse({
        kind: "conversation",
        text: "x".repeat(90001),
      }),
    ).toThrow();
    expect(voiceConversationInstruction(text)).toContain(text);
    expect(voiceConversationInstruction(text)).toContain("explicitly requests");
    expect(VOICE_CONVERSATION_MARKER).not.toContain(text);
  });
  it("grounds fresh undo and corrections in participant timestamps while retaining prior context", () => {
    const context = {
      previouslyHandledThroughMs: 100,
      fragments: [
        { speaker: "user", text: "Make Pine blue", endMs: 100 },
        { speaker: "assistant", text: "Pine is already blue", endMs: 120 },
        { speaker: "user", text: "Undo that", endMs: 150 },
        { speaker: "user", text: "Actually cancel that", endMs: 160 },
      ],
      completedTasks: [{ text: "Made Pine blue" }],
      pendingClarification: { question: "Left or right?" },
      sessionTranscript: {
        text: "Earlier discussion and exact source wording",
      },
    };
    expect(freshParticipantFragmentIndexes(context)).toEqual([2, 3]);
    const instruction = voiceConversationInstruction(JSON.stringify(context));
    expect(instruction).toContain("Fresh participant fragment indexes: [2,3]");
    expect(instruction).toContain(JSON.stringify(context));
    expect(
      freshParticipantFragmentIndexes({
        fragments: [
          { speaker: "user", endMs: Number.NaN },
          { speaker: "user", text: "legacy wording" },
          null,
        ],
      }),
    ).toEqual([]);
    expect(freshParticipantFragmentIndexes(null)).toEqual([]);
    expect(() => voiceConversationInstruction("legacy wording")).not.toThrow();
  });
  it("leaves room for the allowed canvas projection and conversation in one provider request", () => {
    expect(VOICE_REQUEST_MAX_BYTES).toBeGreaterThan(
      AI_PROJECTION_MAX_SERIALIZED_BYTES +
        LIVE_CONVERSATION_MAX_CHARACTERS * 4 +
        64 * 1024,
    );
  });
  it("binds request text and kind to the authenticated signature", () => {
    const question = {
      kind: "conversation" as const,
      text: "Which objects overlap?",
    };
    const signature = liveDelegationSignature(
      "test-key",
      "session",
      "task",
      question,
    );
    expect(
      liveDelegationSignature("test-key", "session", "task", {
        ...question,
        kind: "comment",
      }),
    ).not.toBe(signature);
    expect(
      liveDelegationSignature("test-key", "session", "task", {
        ...question,
        text: "Different request",
      }),
    ).not.toBe(signature);
  });
});
