import { expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  recordNativeDecisionUsage,
  nativeUsageSummary,
} from "./native-decisions-usage";
it("records usage under the current worker and keeps missing usage unconfirmed", async () => {
  const rpc = vi.fn().mockResolvedValue({ error: null });
  const db = { rpc } as unknown as SupabaseClient;
  await recordNativeDecisionUsage(
    db,
    "session",
    "worker",
    "delegation",
    "completed",
    { model: "gpt-6-luna", answers: [] },
  );
  expect(rpc).toHaveBeenLastCalledWith(
    "record_native_voice_decision",
    expect.objectContaining({
      target_worker: "worker",
      target_status: "unconfirmed",
      target_input_tokens: null,
    }),
  );
  await recordNativeDecisionUsage(
    db,
    "session",
    "worker",
    "delegation",
    "completed",
    {
      model: "gpt-6-luna",
      answers: [],
      usage: { input_tokens: 135, output_tokens: 0 },
    },
  );
  expect(rpc).toHaveBeenLastCalledWith(
    "record_native_voice_decision",
    expect.objectContaining({
      target_status: "completed",
      target_input_tokens: 135,
      target_output_tokens: 0,
    }),
  );
  rpc.mockResolvedValue({ error: { code: "42501" } });
  await expect(
    recordNativeDecisionUsage(db, "session", "worker", "delegation", "pending"),
  ).rejects.toThrow("unavailable");
});
it("aggregates known usage while retaining the nonfinal state of unknown evaluations", async () => {
  const range = vi
    .fn()
    .mockResolvedValueOnce({
      data: Array.from({ length: 500 }, () => ({
        status: "completed",
        charged_units: 17,
      })),
      error: null,
    })
    .mockResolvedValueOnce({
      data: [{ status: "unconfirmed", charged_units: null }],
      error: null,
    });
  const q = { select: () => q, eq: () => q, order: () => q, range };
  expect(
    await nativeUsageSummary(
      { from: () => q } as unknown as SupabaseClient,
      "session",
    ),
  ).toEqual({ units: 8500, final: false });
  expect(range).toHaveBeenLastCalledWith(500, 999);
});
