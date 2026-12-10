import { expect, it } from "vitest";
import {
  conversationDeadlines,
  conversationTimeoutSchema,
  renewableVoiceEnabled,
  renewableWorkerLost,
} from "./conversation-timeout";
import { DEFAULT_LIVE_SETTINGS } from "./live-protocol";
import { readVoiceSettings, writeVoiceSettings } from "./scoped-voice-settings";
it("defaults to no conversation deadline and never substitutes zero or ten", () => {
  expect(conversationDeadlines(1000, null)).toEqual({
    wrapUpAt: null,
    endAt: null,
  });
  expect(conversationDeadlines(1000)).toEqual({ wrapUpAt: null, endAt: null });
  expect(DEFAULT_LIVE_SETTINGS.conversationTimeoutMinutes).toBeNull();
  for (const bad of [0, -1, 1.5, Infinity, NaN, Number.MAX_SAFE_INTEGER])
    expect(conversationTimeoutSchema.safeParse(bad).success).toBe(false);
});
it("anchors wind-down and grace to the original start, independent of worker renewals", () => {
  expect(conversationDeadlines(1000, 10)).toEqual({
    wrapUpAt: 601000,
    endAt: 721000,
  });
  expect(conversationDeadlines(1000, 30)).toEqual({
    wrapUpAt: 1801000,
    endAt: 1921000,
  });
});
it("isolates timeout per canvas, preserves prompts and allows clearing it", () => {
  const a = "10000000-0000-4000-8000-000000000001",
    b = "20000000-0000-4000-8000-000000000001";
  const first = writeVoiceSettings(
    null,
    { ...DEFAULT_LIVE_SETTINGS, conversationTimeoutMinutes: 10 },
    a,
  );
  const second = writeVoiceSettings(
    first,
    { ...readVoiceSettings(first, b), conversationTimeoutMinutes: 30 },
    b,
  );
  expect(readVoiceSettings(second, a).conversationTimeoutMinutes).toBe(10);
  const cleared = writeVoiceSettings(
    second,
    { ...readVoiceSettings(second, a), conversationTimeoutMinutes: null },
    a,
  );
  expect(readVoiceSettings(cleared, a).conversationTimeoutMinutes).toBeNull();
  expect(readVoiceSettings(cleared, b).conversationTimeoutMinutes).toBe(30);
  const old = { ...DEFAULT_LIVE_SETTINGS };
  delete old.conversationTimeoutMinutes;
  expect(readVoiceSettings(old, a).conversationTimeoutMinutes).toBeNull();
});
it("requires both explicit deployment flags", () => {
  expect(
    renewableVoiceEnabled({ THINKING_CANVAS_VOICE_RENEWAL_ENABLED: "true" }),
  ).toBe(false);
  expect(
    renewableVoiceEnabled({
      THINKING_CANVAS_VOICE_RENEWAL_ENABLED: "true",
      THINKING_CANVAS_VOICE_USAGE_POLICY: "owner_managed",
    }),
  ).toBe(true);
});

it("ends supervision after a killed worker but tolerates a bounded planned transfer", () => {
  const now = 100000;
  expect(
    renewableWorkerLost(
      { worker_protocol: 2, heartbeat_at: new Date(now - 12000).toISOString() },
      now,
    ),
  ).toBe(false);
  expect(
    renewableWorkerLost(
      { worker_protocol: 2, heartbeat_at: new Date(now - 31000).toISOString() },
      now,
    ),
  ).toBe(true);
  expect(
    renewableWorkerLost({ worker_protocol: 2, heartbeat_at: null }, now),
  ).toBe(true);
  expect(
    renewableWorkerLost({ worker_protocol: 1, heartbeat_at: null }, now),
  ).toBe(false);
  expect(
    renewableWorkerLost(
      { worker_protocol: 2, ended_at: new Date(now).toISOString() },
      now,
    ),
  ).toBe(false);
});
