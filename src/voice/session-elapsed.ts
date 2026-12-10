/** Wall-clock duration of one conversation, independent of worker and microphone state. */
export function conversationElapsedSeconds(
  startedAt: string | undefined,
  now = Date.now(),
) {
  const start = startedAt === undefined ? NaN : Date.parse(startedAt);
  return Number.isFinite(start) && Number.isFinite(now)
    ? Math.max(0, Math.floor((now - start) / 1000))
    : undefined;
}
export function formatConversationElapsed(seconds: number) {
  const safe = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
  return `${String(Math.floor(safe / 60)).padStart(2, "0")}:${String(safe % 60).padStart(2, "0")}`;
}
export function spokenConversationElapsed(seconds: number) {
  const total = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(total / 3600),
    minutes = Math.floor(total / 60) % 60,
    remainder = total % 60;
  const parts = [
    hours ? `${hours} hour${hours === 1 ? "" : "s"}` : "",
    minutes ? `${minutes} minute${minutes === 1 ? "" : "s"}` : "",
    remainder || !total
      ? `${remainder} second${remainder === 1 ? "" : "s"}`
      : "",
  ].filter(Boolean);
  return parts.length > 1
    ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`
    : parts[0];
}
export function sessionClockInstruction(seconds?: number) {
  return seconds !== undefined && Number.isSafeInteger(seconds) && seconds >= 0
    ? `Application-measured elapsed time for the current voice session: ${seconds} seconds (${spokenConversationElapsed(seconds)}). This includes pauses and microphone muting and does not reset on worker renewal. Use this measurement for current-session duration questions; do not estimate from the transcript or confuse it with a previous session's duration.`
    : "No application-measured elapsed time is available. If asked for the current session duration, say the timer is unavailable rather than guessing.";
}
