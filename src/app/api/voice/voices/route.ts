import { z } from "zod";
import { getAuthenticatedUser } from "@/lib/auth/session";
import { voiceService, voiceEnabled } from "@/voice/voice-server";
import {
  customVoicesEnabled,
  loadCustomVoices,
} from "@/voice/custom-voices-server";
import { createCustomVoiceSchema } from "@/voice/custom-voices";
import { isSameOriginVoiceRequest } from "@/voice/request-origin";
const headers = { "Cache-Control": "no-store" };
export async function GET() {
  const user = await getAuthenticatedUser();
  if (!user)
    return Response.json(
      { error: "Please sign in again." },
      { status: 401, headers },
    );
  if (!customVoicesEnabled())
    return Response.json({ available: false, voices: [] }, { headers });
  try {
    const voices = await loadCustomVoices(user.id);
    return Response.json(
      {
        available: true,
        voices: voices.map(({ id, name, description, status }) => ({
          id,
          name,
          description,
          status,
        })),
      },
      { headers },
    );
  } catch {
    return Response.json(
      { error: "Saved voices are temporarily unavailable." },
      { status: 503, headers },
    );
  }
}
export async function POST(request: Request) {
  if (!isSameOriginVoiceRequest(request))
    return Response.json(
      { error: "Request origin rejected." },
      { status: 403, headers },
    );
  const user = await getAuthenticatedUser();
  if (!user)
    return Response.json(
      { error: "Please sign in again." },
      { status: 401, headers },
    );
  if (!voiceEnabled() || !customVoicesEnabled())
    return Response.json(
      { error: "Custom voice creation is temporarily unavailable." },
      { status: 503, headers },
    );
  const text = await request.text();
  if (new TextEncoder().encode(text).length > 12000)
    return new Response(null, { status: 413, headers });
  const parsed = createCustomVoiceSchema.safeParse(
    (() => {
      try {
        return JSON.parse(text);
      } catch {
        return null;
      }
    })(),
  );
  if (!parsed.success)
    return Response.json(
      {
        error:
          "Use a unique voice name (2–60 letters, numbers, spaces or hyphens) and a description of 10–2,000 characters.",
      },
      { status: 400, headers },
    );
  const { requestId, name, description } = parsed.data;
  const db = voiceService();
  const reservation = await db.rpc("reserve_custom_voice", {
    target_owner: user.id,
    target_id: requestId,
    target_name: name,
    target_description: description,
  });
  if (reservation.error)
    return Response.json(
      {
        error:
          "Voice creation could not start. The name may already exist, your library may be full, or creation is temporarily rate limited.",
      },
      { status: 409, headers },
    );
  const claim = z
    .object({
      created: z.boolean(),
      voice: z.object({
        id: z.uuid(),
        owner_id: z.uuid(),
        name: z.string(),
        description: z.string(),
        status: z.string(),
      }),
    })
    .safeParse(reservation.data);
  if (!claim.success || claim.data.voice.owner_id !== user.id)
    return Response.json(
      { error: "Voice creation could not be verified." },
      { status: 503, headers },
    );
  if (!claim.data.created)
    return Response.json(
      { voice: claim.data.voice, pending: claim.data.voice.status !== "ready" },
      { status: claim.data.voice.status === "ready" ? 200 : 202, headers },
    );
  let providerId: string | undefined;
  let knownFailure = false;
  try {
    const response = await fetch("https://api.openai.com/v1/audio/voices", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${process.env.OPENAI_API_KEY!}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        type: "prompt",
        name,
        prompt: description,
        model: "auto",
      }),
      signal: AbortSignal.timeout(60000),
    });
    if (!response.ok) {
      knownFailure = [400, 401, 403, 404, 409, 422, 429].includes(
        response.status,
      );
      throw new Error("Voice provider unavailable");
    }
    providerId = z
      .object({ id: z.string().regex(/^voice_[A-Za-z0-9_-]{1,190}$/) })
      .parse(await response.json()).id;
    const result = await db
      .from("custom_voices")
      .update({
        provider_voice_id: providerId,
        status: "ready",
        updated_at: new Date().toISOString(),
      })
      .eq("id", requestId)
      .eq("owner_id", user.id)
      .eq("status", "creating")
      .select("id")
      .single();
    if (result.error || !result.data)
      throw new Error("Voice creation needs reconciliation");
    return Response.json(
      { voice: { id: requestId, name, description, status: "ready" } },
      { status: 201, headers },
    );
  } catch {
    await db
      .from("custom_voices")
      .update({
        status: knownFailure ? "failed" : "unknown",
        ...(providerId ? { provider_voice_id: providerId } : {}),
        updated_at: new Date().toISOString(),
      })
      .eq("id", requestId)
      .eq("owner_id", user.id)
      .eq("status", "creating");
    return Response.json(
      {
        error: knownFailure
          ? "OpenAI could not create this voice. Check the description, project access and voice quota before trying a new request."
          : "Voice creation was interrupted and its outcome needs checking. Refresh your library; this request will not be sent again automatically.",
        uncertain: !knownFailure,
      },
      { status: 503, headers },
    );
  }
}
