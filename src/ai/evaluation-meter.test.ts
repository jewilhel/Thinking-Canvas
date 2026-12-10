import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { EvaluationBatch } from "./evaluation-meter";
vi.mock("server-only", () => ({}));

describe("shared evaluation accounting", () => {
  it("reports known and unknown charges without releasing rejected settlements", async () => {
    const rpc = vi.fn(async (name: string, args: Record<string, unknown>) => ({
      error: null,
      data: name.startsWith("reserve_") ? args.target_id : null,
    }));
    const batch = await EvaluationBatch.reserve(
      { rpc } as unknown as SupabaseClient<Database>,
      100,
    );
    const meter = batch.meter("typesafe");
    const known = await meter.reserve(100);
    await meter.settle(known, 12);
    const unknown = await meter.reserve(200);
    await meter.settle(unknown, null);
    expect(batch.summary().map((attempt) => attempt.conservativeUnits)).toEqual(
      [12, 200],
    );
    expect(batch.summary().every((attempt) => attempt.settled)).toBe(true);
    await batch.finish();
    expect(rpc).toHaveBeenLastCalledWith("finish_ai_evaluation_batch", {
      target_id: batch.id,
    });
  });

  it("leaves a rejected settlement pending for reconciliation", async () => {
    const rpc = vi.fn(async (name: string, args: Record<string, unknown>) => ({
      error:
        name === "finish_ai_evaluation_attempt"
          ? { message: "unavailable" }
          : null,
      data: args.target_id,
    }));
    const batch = await EvaluationBatch.reserve({
      rpc,
    } as unknown as SupabaseClient<Database>);
    const meter = batch.meter("openai");
    const id = await meter.reserve(300);
    await expect(meter.settle(id, 20)).rejects.toThrow("reconciliation");
    expect(batch.summary()[0]).toMatchObject({
      settled: false,
      conservativeUnits: 300,
    });
  });
});
