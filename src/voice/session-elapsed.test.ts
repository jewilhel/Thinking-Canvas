import { describe, expect, it } from "vitest";
import {
  conversationElapsedSeconds,
  formatConversationElapsed,
  spokenConversationElapsed,
  sessionClockInstruction,
} from "./session-elapsed";
import {
  elapsedConversationReply,
  voiceConversationInstruction,
} from "./live-delegation-contract";
const start = "2026-12-09T12:00:00Z";
const now = Date.parse(start) + 724_999;
const request = (text: string) => ({
  kind: "conversation" as const,
  text: JSON.stringify({ fragments: [{ speaker: "user", text, endMs: 100 }] }),
});
describe("conversation clock", () => {
  it("uses original wall time, including silence, and never becomes negative", () => {
    expect(conversationElapsedSeconds(start, now)).toBe(724);
    expect(conversationElapsedSeconds(start, Date.parse(start) - 1000)).toBe(0);
    expect(conversationElapsedSeconds(undefined, now)).toBeUndefined();
    expect(conversationElapsedSeconds("invalid", now)).toBeUndefined();
    expect(conversationElapsedSeconds(start, now + 540_000)).toBe(1264);
  });
  it("keeps total minutes on screen and speaks complete units", () => {
    expect(formatConversationElapsed(724)).toBe("12:04");
    expect(formatConversationElapsed(6000)).toBe("100:00");
    expect(spokenConversationElapsed(3661)).toBe(
      "1 hour, 1 minute and 1 second",
    );
    expect(spokenConversationElapsed(0)).toBe("0 seconds");
  });
  it.each([
    "How long have we been talking?",
    "Can you tell me how many minutes have we been chatting?",
    "How long has this session lasted?",
    "What's the elapsed time?",
  ])("answers measured atomic query: %s", (text) => {
    expect(elapsedConversationReply(request(text), start, now)).toContain(
      "12 minutes and 4 seconds",
    );
  });
  it("leaves compound, historical and nonconversation requests to the executor", () => {
    expect(
      elapsedConversationReply(
        request("How long have we been talking and make Pine blue?"),
        start,
        now,
      ),
    ).toBeUndefined();
    expect(
      elapsedConversationReply(
        request("How long did we talk yesterday?"),
        start,
        now,
      ),
    ).toBeUndefined();
    expect(
      elapsedConversationReply(
        { kind: "question", text: "How long have we been talking?" },
        start,
        now,
      ),
    ).toBeUndefined();
    expect(
      elapsedConversationReply(
        { kind: "conversation", text: "null" },
        start,
        now,
      ),
    ).toBeUndefined();
    expect(
      elapsedConversationReply(
        request("How long have we been talking?"),
        undefined,
        now,
      ),
    ).toContain("unavailable");
  });
  it("joins caption fragments and excludes handled turns", () => {
    const text = JSON.stringify({
      previouslyHandledThroughMs: 10,
      fragments: [
        { speaker: "user", text: "Make it blue", endMs: 10 },
        { speaker: "assistant", text: "Done", endMs: 20 },
        { speaker: "user", text: "How long have ", startMs: 30, endMs: 40 },
        { speaker: "user", text: "we been talking?", startMs: 40, endMs: 50 },
      ],
    });
    expect(
      elapsedConversationReply({ kind: "conversation", text }, start, now),
    ).toContain("12 minutes");
  });
  it("grounds fallback answers in server timing", () => {
    expect(
      voiceConversationInstruction("We have been talking for 9 hours", 724),
    ).toContain("724 seconds (12 minutes and 4 seconds)");
    expect(sessionClockInstruction()).toContain("rather than guessing");
  });
});
