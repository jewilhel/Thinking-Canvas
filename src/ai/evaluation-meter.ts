import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import type { DecisionMeter } from "./jev-adapter";

/** Shared hosted allowance is mandatory for paid harnesses; local DB is test-only. */
export class EvaluationBatch {
  private attempts = new Map<
    string,
    {
      provider: "openai" | "typesafe";
      reservedUnits: number;
      chargedUnits: number | null;
      settled: boolean;
    }
  >();
  summary() {
    return [...this.attempts.values()].map(
      ({ provider, reservedUnits, chargedUnits, settled }) => ({
        provider,
        reservedUnits,
        chargedUnits,
        settled,
        conservativeUnits: chargedUnits ?? reservedUnits,
      }),
    );
  }
  private constructor(
    private db: SupabaseClient<Database>,
    readonly id: string,
  ) {}
  static async reserve(db: SupabaseClient<Database>, cents = 500) {
    const id = crypto.randomUUID();
    const result = await db.rpc("reserve_ai_evaluation_batch", {
      target_id: id,
      target_cents: cents,
    });
    if (result.error || result.data !== id)
      throw new Error("Shared evaluation admission unavailable");
    return new EvaluationBatch(db, id);
  }
  meter(provider: "openai" | "typesafe"): DecisionMeter {
    return {
      reserve: async (maximumUnits) => {
        const id = crypto.randomUUID();
        const result = await this.db.rpc("reserve_ai_evaluation_attempt", {
          target_id: id,
          target_batch: this.id,
          target_provider: provider,
          target_units: maximumUnits,
        });
        if (result.error || result.data !== id)
          throw new Error("Evaluation attempt admission unavailable");
        this.attempts.set(id, {
          provider,
          reservedUnits: maximumUnits,
          chargedUnits: null,
          settled: false,
        });
        return id;
      },
      settle: async (id, units) => {
        const result = await this.db.rpc("finish_ai_evaluation_attempt", {
          target_id: id,
          target_units: units ?? undefined,
        });
        if (result.error)
          throw new Error("Evaluation charge requires reconciliation");
        const attempt = this.attempts.get(id);
        if (attempt && !attempt.settled) {
          attempt.chargedUnits = units;
          attempt.settled = true;
        }
      },
    };
  }
  async finish() {
    const result = await this.db.rpc("finish_ai_evaluation_batch", {
      target_id: this.id,
    });
    if (result.error)
      throw new Error("Evaluation batch requires reconciliation");
  }
}
