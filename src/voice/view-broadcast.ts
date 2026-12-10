import { createHmac, timingSafeEqual } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { instructionViewSchema, type InstructionView } from "./canvas-view";
import { z } from "zod";
import { sealWorkerAccess } from "./worker-access";
import { signNativeSnapshot } from "./native-decisions";
import type { NativeCanvasSnapshot } from "./native-decisions-contract";
const messageSchema = z.strictObject({
  view: instructionViewSchema,
  signature: z.string().regex(/^[a-f0-9]{64}$/),
});
export function signInstructionView(
  key: string,
  id: string,
  view: InstructionView,
) {
  return createHmac("sha256", key)
    .update(
      JSON.stringify(["voice-view-v1", id, instructionViewSchema.parse(view)]),
    )
    .digest("hex");
}
export function verifyInstructionView(
  key: string,
  id: string,
  payload: unknown,
) {
  const parsed = messageSchema.safeParse(payload);
  if (!parsed.success) return null;
  const expected = signInstructionView(key, id, parsed.data.view);
  return timingSafeEqual(
    Buffer.from(expected, "hex"),
    Buffer.from(parsed.data.signature, "hex"),
  )
    ? parsed.data.view
    : null;
}
export async function publishInstructionView(
  db: SupabaseClient,
  key: string,
  id: string,
  view: InstructionView,
  access?: { cookie: string; at: number },
  native?: NativeCanvasSnapshot,
) {
  const channel = db.channel(`voice-view:${id}`, { config: { private: true } });
  try {
    const result = await channel.httpSend("view", {
      view,
      signature: signInstructionView(key, id, view),
    });
    if (!result.success) throw new Error("View sync unavailable");
    if (native) {
      const result = await channel.httpSend("native-context", {
        snapshot: native,
        signature: signNativeSnapshot(key, id, native),
      });
      if (!result.success) throw new Error("Native context sync unavailable");
    }
    if (access) {
      const refreshed = await channel.httpSend(
        "access",
        sealWorkerAccess(key, id, access.cookie, access.at),
      );
      if (!refreshed.success) throw new Error("Worker access sync unavailable");
    }
  } finally {
    await db.removeChannel(channel).catch(() => {});
  }
}
