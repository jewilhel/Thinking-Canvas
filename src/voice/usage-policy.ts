/** Server-only rollout switch. Legacy sessions retain their original policy. */
export function ownerManagedVoiceUsage(
  env: Record<string, string | undefined>,
) {
  return env.THINKING_CANVAS_VOICE_USAGE_POLICY === "owner_managed";
}
/** Undefined marks a legacy session; unknown usage remains observable in both modes. */
export function liveUsageRequiresBudgetStop(
  session: { accounting_version?: number; reserved_cents: number },
  usageUnits: number,
) {
  return (
    session.accounting_version !== 3 &&
    usageUnits + 60_000 >= session.reserved_cents * 12_000
  );
}
