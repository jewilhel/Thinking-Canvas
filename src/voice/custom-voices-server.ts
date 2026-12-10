import "server-only";
import { voiceService } from "./voice-server";
import { customVoiceSchema, type CustomVoice } from "./custom-voices";
export const customVoicesEnabled = () =>
  process.env.THINKING_CANVAS_CUSTOM_VOICES_ENABLED === "true";
export async function loadCustomVoices(
  ownerId: string,
): Promise<CustomVoice[]> {
  if (!customVoicesEnabled()) return [];
  const { data, error } = await voiceService()
    .from("custom_voices")
    .select("id,name,description,status,provider_voice_id")
    .eq("owner_id", ownerId)
    .order("created_at");
  if (error)
    throw new Error(
      "Your saved voice library could not be loaded. Try again before starting voice.",
    );
  return (data ?? []).map((row) =>
    customVoiceSchema.parse({
      ...row,
      providerVoiceId: row.provider_voice_id ?? undefined,
    }),
  );
}
