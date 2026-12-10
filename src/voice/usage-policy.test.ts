import { describe, expect, it } from "vitest";
import {
  liveUsageRequiresBudgetStop,
  ownerManagedVoiceUsage,
} from "./usage-policy";
describe("owner-managed voice usage", () => {
  it("requires the explicit server rollout value", () => {
    expect(ownerManagedVoiceUsage({})).toBe(false);
    expect(
      ownerManagedVoiceUsage({
        THINKING_CANVAS_VOICE_USAGE_POLICY: "owner_managed",
      }),
    ).toBe(true);
    expect(
      ownerManagedVoiceUsage({ THINKING_CANVAS_VOICE_USAGE_POLICY: "typo" }),
    ).toBe(false);
  });
  it("keeps historical sessions capped", () => {
    expect(liveUsageRequiresBudgetStop({ reserved_cents: 1 }, 12000)).toBe(
      true,
    );
    expect(
      liveUsageRequiresBudgetStop(
        { accounting_version: 2, reserved_cents: 1000 },
        0,
      ),
    ).toBe(false);
  });
  it("never closes a version 3 session for spending", () => {
    expect(
      liveUsageRequiresBudgetStop(
        { accounting_version: 3, reserved_cents: 0 },
        100_000_000,
      ),
    ).toBe(false);
  });
});
