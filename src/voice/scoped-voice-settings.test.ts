import { expect, it } from "vitest";
import { DEFAULT_LIVE_SETTINGS as defaults } from "./live-protocol";
import { readVoiceSettings, writeVoiceSettings } from "./scoped-voice-settings";
const a = "00000000-0000-4000-8000-000000000001",
  b = "00000000-0000-4000-8000-000000000002";
it("isolates canvas prompts and voices while retaining the shared timeout", () => {
  const first = writeVoiceSettings(
    null,
    {
      ...defaults,
      greeting: "A greeting",
      instructions: "A instructions",
      goodbye: "A goodbye",
    },
    a,
  );
  const second = writeVoiceSettings(
    first,
    {
      ...defaults,
      greeting: "B greeting",
      instructions: "B instructions",
      goodbye: "B goodbye",
      voice: "cedar",
      idleSeconds: 180,
    },
    b,
  );
  expect(readVoiceSettings(second, a)).toMatchObject({
    greeting: "A greeting",
    instructions: "A instructions",
    goodbye: "A goodbye",
    voice: "marin",
    idleSeconds: 180,
  });
  expect(readVoiceSettings(second, b).greeting).toBe("B greeting");
  expect(readVoiceSettings(second, b).voice).toBe("cedar");
  const reset = writeVoiceSettings(
    second,
    {
      ...readVoiceSettings(second, a),
      greeting: defaults.greeting,
      instructions: defaults.instructions,
      goodbye: defaults.goodbye,
    },
    a,
  );
  expect(readVoiceSettings(reset, a)).toEqual({
    ...defaults,
    voice: "marin",
    idleSeconds: 180,
  });
  expect(readVoiceSettings(reset, b).greeting).toBe("B greeting");
});
it("preserves untouched legacy canvases when the first scoped edit is saved", () => {
  const legacy = {
    ...defaults,
    greeting: "Old shared greeting",
    instructions: "Old instructions",
    goodbye: "Old goodbye",
  };
  expect(readVoiceSettings(legacy, a)).toEqual(legacy);
  const saved = writeVoiceSettings(
    legacy,
    { ...legacy, greeting: "Only A" },
    a,
  );
  expect(readVoiceSettings(saved, b)).toEqual(legacy);
  expect(readVoiceSettings(saved, a).greeting).toBe("Only A");
  expect(readVoiceSettings(null, b)).toEqual(defaults);
});
it("rejects malformed scopes and corrupt envelopes rather than losing saved prompts", () => {
  expect(() => writeVoiceSettings(null, defaults, "bad-id")).toThrow();
  expect(() =>
    readVoiceSettings({ version: 2, defaults, canvases: { "bad-id": {} } }),
  ).toThrow();
});

it("preserves the effective voice of old version-2 canvases before independent voice edits", () => {
  const old = {
    version: 2,
    defaults: { ...defaults, voice: "cedar" },
    canvases: {
      [a]: { greeting: "A", instructions: "A", goodbye: "A" },
      [b]: { greeting: "B", instructions: "B", goodbye: "B" },
    },
  };
  const next = writeVoiceSettings(
    old,
    { ...readVoiceSettings(old, a), voice: "nuri" },
    a,
  );
  expect(readVoiceSettings(next, a).voice).toBe("nuri");
  expect(readVoiceSettings(next, b).voice).toBe("cedar");
  expect(readVoiceSettings(next).voice).toBe("cedar");
});

it("defaults connection tone off for older records and saves the shared preference without changing canvas prompts", () => {
  const { connectionTone: _tone, ...old } = defaults;
  void _tone;
  expect(readVoiceSettings(old, a).connectionTone).toBe(false);
  const saved = writeVoiceSettings(
    old,
    { ...defaults, connectionTone: true, greeting: "Only A" },
    a,
  );
  expect(readVoiceSettings(saved, a).connectionTone).toBe(true);
  expect(readVoiceSettings(saved, b).connectionTone).toBe(true);
  expect(readVoiceSettings(saved, b).greeting).toBe(defaults.greeting);
  expect(readVoiceSettings(saved, a).greeting).toBe("Only A");
});
