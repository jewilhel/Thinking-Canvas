import { describe, expect, it } from "vitest";
import {
  buildLiveSession,
  LIVE_GREETING_READY_MARKER,
  DEFAULT_LIVE_SETTINGS,
  liveUsageUnits,
  liveSettingsSchema,
  liveUnitsToCents,
} from "./live-protocol";

describe("Live contract and accounting", () => {
  it("holds an immediate greeting or script until the application's playback-ready marker", () => {
    const session = buildLiveSession({
      ...DEFAULT_LIVE_SETTINGS,
      greeting: "Start speaking immediately.",
    });
    expect(session.instructions).toContain(
      "Remain silent until a trusted application session-wide commentary contains " +
        LIVE_GREETING_READY_MARKER,
    );
    expect(session.instructions).toContain(
      "Those preferences apply after the marker",
    );
    expect(session.instructions).toContain("never words to say aloud");
    expect(session.instructions).toContain(
      "Do not repeat the greeting on later updates or worker renewal",
    );
  });
  it("combines greeting, conversation and goodbye while preserving old presets", () => {
    const legacy = {
      voice: "marin",
      instructions: "Existing wording",
      idleSeconds: 120,
      idleWarningSeconds: 15,
    };
    expect(liveSettingsSchema.parse(legacy)).toMatchObject({
      greeting: "",
      goodbye: "",
      instructions: "Existing wording",
    });
    const session = buildLiveSession({
      ...DEFAULT_LIVE_SETTINGS,
      greeting: "Welcome back.",
      instructions: "Let me finish.",
      goodbye: "End warmly.",
    });
    expect(session.instructions).toContain(
      "Greeting:\nWelcome back.\n\nLet me finish.\n\nGoodbye:\nEnd warmly.",
    );
    expect(
      buildLiveSession(liveSettingsSchema.parse(legacy)).instructions,
    ).toMatch(/^Existing wording/);
  });
  it("pins privacy, delegation, and browser permissions independently of tuning", () => {
    const session = buildLiveSession(DEFAULT_LIVE_SETTINGS);
    expect(session.store).toBe(false);
    expect(session.delegation).toEqual({ type: "client" });
    expect(session.client?.data_channel.allowed_client_events).toEqual([
      "session.input_audio.mute",
      "session.input_audio.unmute",
      "session.close",
    ]);
    expect(() =>
      buildLiveSession({ ...DEFAULT_LIVE_SETTINGS, store: true } as never),
    ).toThrow();
  });
  it("uses the documented model-specific handoff signal for canvas work without speaking it", () => {
    const session = buildLiveSession(DEFAULT_LIVE_SETTINGS);
    expect(session.instructions).toContain("Generate <|SpawnThinking|> when:");
    expect(session.instructions).toContain(
      "Do not generate <|SpawnThinking|> when:",
    );
    expect(session.instructions).toContain("never say its name aloud");
    expect(session.instructions).toContain(
      "never substitute spoken acknowledgment for this signal",
    );
    expect(session.instructions).toContain("selection, color change, or undo");
    expect(session.delegation).toEqual({ type: "client" });
  });
  it("credits startup and preserves fractional cents until settlement", () => {
    expect(liveUsageUnits(0)).toBe(15000);
    expect(liveUsageUnits(15)).toBe(15000);
    expect(liveUsageUnits(60)).toBe(60000);
    expect(liveUnitsToCents(liveUsageUnits(600)!)).toBe(50);
    expect(liveUnitsToCents(liveUsageUnits(300)!)).toBe(25);
    expect(liveUnitsToCents(liveUsageUnits(3600)!)).toBe(300);
    expect(liveUsageUnits(15.001)).toBe(15001);
  });
  it("does not turn unknown or malformed usage into a refund", () => {
    for (const value of [
      undefined,
      null,
      -1,
      NaN,
      Infinity,
      "60",
      Number.MAX_VALUE,
    ])
      expect(liveUsageUnits(value)).toBeNull();
    expect(() => liveUnitsToCents(-1)).toThrow();
  });
});
