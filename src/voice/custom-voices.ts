import { z } from "zod";
import { liveVoiceNameSchema } from "./voice-names";
export const voiceSelectionSchema = z.union([
  liveVoiceNameSchema,
  z
    .string()
    .regex(
      /^custom:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    ),
]);
export type VoiceSelection = z.infer<typeof voiceSelectionSchema>;
export const customVoiceSchema = z.object({
  id: z.uuid(),
  name: z.string().min(2).max(60),
  description: z.string().min(1).max(2000),
  status: z.enum(["creating", "ready", "unknown", "failed"]),
  providerVoiceId: z
    .string()
    .regex(/^voice_[A-Za-z0-9_-]{1,190}$/)
    .optional(),
});
export type CustomVoice = z.infer<typeof customVoiceSchema>;
export const createCustomVoiceSchema = z.strictObject({
  requestId: z.uuid(),
  name: z
    .string()
    .trim()
    .regex(/^[A-Za-z][A-Za-z0-9 -]{1,59}$/)
    .refine(
      (name) => !liveVoiceNameSchema.safeParse(name.toLowerCase()).success,
      "Choose a name different from a built-in voice",
    ),
  description: z.string().trim().min(10).max(2000),
});
export function resolveVoice(value: string, voices: CustomVoice[] = []) {
  const builtin = liveVoiceNameSchema.safeParse(value.trim().toLowerCase());
  if (builtin.success)
    return {
      voice: builtin.data,
      name: builtin.data,
      audio: builtin.data,
      description: "",
    };
  const saved = voices.find(
    (v) =>
      `custom:${v.id}` === value ||
      v.name.toLowerCase() === value.trim().toLowerCase(),
  );
  if (!saved || saved.status !== "ready" || !saved.providerVoiceId)
    throw new Error(
      "The requested saved voice is not available in your voice library. Choose an available voice before starting.",
    );
  return {
    voice: `custom:${saved.id}`,
    name: saved.name,
    audio: { id: saved.providerVoiceId },
    description: saved.description,
  };
}
