import { z } from "zod";
import {
  DEFAULT_LIVE_SETTINGS,
  liveSettingsSchema,
  type LiveSettings,
} from "./live-protocol";
const prompts = liveSettingsSchema
  .pick({
    greeting: true,
    instructions: true,
    goodbye: true,
  })
  .extend({
    voice: liveSettingsSchema.shape.voice.optional(),
    conversationTimeoutMinutes:
      liveSettingsSchema.shape.conversationTimeoutMinutes,
  });
const envelope = z.strictObject({
  version: z.literal(2),
  defaults: liveSettingsSchema,
  canvases: z
    .record(z.uuid(), prompts)
    .refine((v) => Object.keys(v).length <= 200),
});
export function readVoiceSettings(
  value: unknown,
  canvasId?: string,
): LiveSettings {
  if (value == null) return { ...DEFAULT_LIVE_SETTINGS };
  const scoped = envelope.safeParse(value);
  if (scoped.success)
    return {
      ...DEFAULT_LIVE_SETTINGS,
      ...scoped.data.defaults,
      ...(canvasId ? scoped.data.canvases[canvasId] : {}),
    };
  return { ...DEFAULT_LIVE_SETTINGS, ...liveSettingsSchema.parse(value) };
}
export function writeVoiceSettings(
  value: unknown,
  settings: LiveSettings,
  canvasId?: string,
) {
  const scoped = envelope.safeParse(value);
  const previous = scoped.success
    ? scoped.data
    : { version: 2 as const, defaults: readVoiceSettings(value), canvases: {} };
  if (!canvasId) return envelope.parse({ ...previous, defaults: settings });
  return envelope.parse({
    ...previous,
    defaults: {
      ...previous.defaults,
      connectionTone: settings.connectionTone,
      idleSeconds: settings.idleSeconds,
      idleWarningSeconds: settings.idleWarningSeconds,
    },
    canvases: {
      ...previous.canvases,
      [canvasId]: {
        voice: settings.voice,
        conversationTimeoutMinutes: settings.conversationTimeoutMinutes ?? null,
        greeting: settings.greeting,
        instructions: settings.instructions,
        goodbye: settings.goodbye,
      },
    },
  });
}
