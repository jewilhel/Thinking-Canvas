import { z } from "zod";
/** Valid timestamp arithmetic is a technical bound, not a session usage quota. */
export const conversationTimeoutSchema = z
  .number()
  .int()
  .positive()
  .refine(
    (minutes) =>
      Number.isSafeInteger(minutes) &&
      Number.isFinite(
        new Date(Date.now() + minutes * 60_000 + 120_000).getTime(),
      ),
    "Conversation timeout is outside the supported date range.",
  )
  .nullable()
  .optional();
export function conversationDeadlines(
  startedAt: number,
  minutes?: number | null,
) {
  const parsed = conversationTimeoutSchema.parse(minutes);
  if (parsed == null) return { wrapUpAt: null, endAt: null };
  const wrapUpAt = startedAt + parsed * 60_000,
    endAt = wrapUpAt + 120_000;
  if (!Number.isFinite(new Date(endAt).getTime()))
    throw new Error("Conversation deadline overflow");
  return { wrapUpAt, endAt };
}
export function renewableVoiceEnabled(env: Record<string, string | undefined>) {
  return (
    env.THINKING_CANVAS_VOICE_RENEWAL_ENABLED === "true" &&
    env.THINKING_CANVAS_VOICE_USAGE_POLICY === "owner_managed"
  );
}

/** Browser watchdog for a killed invocation; healthy planned transfers stay below this window. */
export function renewableWorkerLost(
  session: {
    worker_protocol?: number;
    heartbeat_at?: string | null;
    ended_at?: string | null;
    provider_closed_at?: string | null;
  },
  now = Date.now(),
) {
  if (
    session.worker_protocol !== 2 ||
    session.ended_at ||
    session.provider_closed_at
  )
    return false;
  const heartbeat = session.heartbeat_at
    ? Date.parse(session.heartbeat_at)
    : NaN;
  return !Number.isFinite(heartbeat) || now - heartbeat > 30_000;
}
