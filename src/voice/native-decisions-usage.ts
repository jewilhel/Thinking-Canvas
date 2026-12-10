import type { SupabaseClient } from "@supabase/supabase-js";
import { nativeWireDecisionSchema } from "./native-decisions-contract";
export async function recordNativeDecisionUsage(
  db: SupabaseClient,
  sessionId: string,
  worker: string,
  id: string,
  status: "pending" | "completed" | "unconfirmed",
  raw?: unknown,
) {
  const parsed = nativeWireDecisionSchema.safeParse(raw),
    usage = parsed.success ? parsed.data.usage : undefined;
  const result = await db.rpc("record_native_voice_decision", {
    target_session: sessionId,
    target_worker: worker,
    target_delegation: id,
    target_status: status === "completed" && !usage ? "unconfirmed" : status,
    target_input_tokens: usage?.input_tokens ?? null,
    target_output_tokens: usage?.output_tokens ?? null,
  });
  if (result.error)
    throw new Error("Native decision usage recording unavailable");
}
export async function nativeUsageSummary(
  db: SupabaseClient,
  sessionId: string,
) {
  let offset = 0,
    units = 0,
    final = true;
  while (true) {
    const result = await db
      .from("native_voice_decision_usage")
      .select("status,charged_units")
      .eq("session_id", sessionId)
      .order("created_at")
      .range(offset, offset + 499);
    if (result.error) throw new Error("Native decision usage unavailable");
    for (const row of result.data ?? []) {
      units += row.charged_units ?? 0;
      final &&= row.status === "completed";
    }
    if ((result.data?.length ?? 0) < 500) return { units, final };
    offset += 500;
  }
}
