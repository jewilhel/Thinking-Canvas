import { isSameOriginVoiceRequest } from "@/voice/request-origin";
import { getAuthenticatedUser } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { getCanvasRole } from "@/lib/auth/canvas-access";
import {
  readVoiceSettings,
  writeVoiceSettings,
} from "@/voice/scoped-voice-settings";
import { z } from "zod";
import { liveSettingsSchema } from "@/voice/live-protocol";
async function scope(request?: Request) {
  const canvasId = request
    ? (new URL(request.url).searchParams.get("canvasId") ?? undefined)
    : undefined;
  if (canvasId && !z.uuid().safeParse(canvasId).success)
    throw new Error("Invalid canvas");
  return canvasId;
}
export async function GET(request?: Request) {
  const user = await getAuthenticatedUser();
  if (!user) return new Response(null, { status: 401 });
  let canvasId;
  try {
    canvasId = await scope(request);
  } catch {
    return new Response(null, { status: 400 });
  }
  if (canvasId && !(await getCanvasRole(canvasId, user.id)))
    return new Response(null, { status: 403 });
  const db = await createClient();
  const { data, error } = await db
    .from("voice_user_settings")
    .select("settings")
    .eq("user_id", user.id)
    .maybeSingle();
  if (error) return new Response(null, { status: 503 });
  try {
    return Response.json(
      {
        settings: readVoiceSettings(data?.settings, canvasId),
        defaultVoice: readVoiceSettings(data?.settings).voice,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch {
    return new Response(null, { status: 503 });
  }
}
export async function PUT(request: Request) {
  if (!isSameOriginVoiceRequest(request))
    return new Response(null, { status: 403 });
  const user = await getAuthenticatedUser();
  if (!user) return new Response(null, { status: 401 });
  const text = await request.text();
  if (text.length > 16000) return new Response(null, { status: 413 });
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    return new Response(null, { status: 400 });
  }
  const parsed = liveSettingsSchema.safeParse(value);
  if (!parsed.success) return new Response(null, { status: 400 });
  let canvasId;
  try {
    canvasId = await scope(request);
  } catch {
    return new Response(null, { status: 400 });
  }
  if (canvasId && !(await getCanvasRole(canvasId, user.id)))
    return new Response(null, { status: 403 });
  const db = await createClient();
  // Compare-and-swap preserves simultaneous edits to different canvases.
  for (let attempt = 0; attempt < 4; attempt++) {
    const current = await db
      .from("voice_user_settings")
      .select("settings")
      .eq("user_id", user.id)
      .maybeSingle();
    if (current.error) return new Response(null, { status: 503 });
    let next;
    try {
      next = writeVoiceSettings(current.data?.settings, parsed.data, canvasId);
    } catch {
      return new Response(null, { status: 400 });
    }
    if (!current.data) {
      const inserted = await db
        .from("voice_user_settings")
        .insert({ user_id: user.id, settings: next });
      if (!inserted.error) return new Response(null, { status: 204 });
      if (inserted.error.code === "23505") continue;
      return new Response(null, { status: 503 });
    }
    const updated = await db
      .from("voice_user_settings")
      .update({ settings: next })
      .eq("user_id", user.id)
      .eq("settings", JSON.stringify(current.data.settings))
      .select("user_id");
    if (updated.error) return new Response(null, { status: 503 });
    if (updated.data?.length) return new Response(null, { status: 204 });
  }
  return new Response(null, { status: 409 });
}
