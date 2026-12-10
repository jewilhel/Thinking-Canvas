import { expect, it, vi } from "vitest";
import { ids } from "./jev-test-fixture";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  client: vi.fn(),
  service: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth/session", () => ({ getAuthenticatedUser: mocks.auth }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: mocks.client,
  createServiceClient: mocks.service,
}));

it("loads authorized context concurrently but never projects or calls a provider when run admission fails", async () => {
  let rejectAdmission!: (result: { error: { message: string } }) => void;
  const admission = new Promise<{ error: { message: string } }>((resolve) => {
    rejectAdmission = resolve;
  });
  const queried = new Set<string>();
  function query(table: string) {
    queried.add(table);
    const result =
      table === "ai_runs"
        ? {
            data: {
              id: ids.run,
              requested_by: ids.user,
              canvas_id: ids.canvas,
              idempotency_key: ids.idempotency,
              status: "queued",
              invoking_comment_id: ids.comment,
            },
            error: null,
          }
        : { data: null, error: null };
    const builder: Record<string, unknown> = {};
    for (const method of [
      "select",
      "eq",
      "in",
      "order",
      "limit",
      "maybeSingle",
    ])
      builder[method] = () => builder;
    builder.then = (resolve: (value: unknown) => void) =>
      Promise.resolve(result).then(resolve);
    return builder;
  }
  const client = {
    from: query,
    rpc: vi.fn((name: string) =>
      name === "start_ai_run"
        ? admission
        : Promise.resolve({
            data: [{ effective_authority: "trusted_editor" }],
            error: null,
          }),
    ),
  };
  mocks.auth.mockResolvedValue({ id: ids.user });
  mocks.client.mockResolvedValue(client);
  mocks.service.mockReturnValue(client);
  const gateway = { request: vi.fn() };
  const checkpoint = vi.fn();
  const { completeAiRun } = await import("./collaborator-run-service");
  const work = completeAiRun(
    { runId: ids.run, canvasId: ids.canvas },
    { gateway, onCheckpoint: checkpoint },
  );
  await vi.waitFor(() => expect(queried.has("canvas_updates")).toBe(true));
  expect(gateway.request).not.toHaveBeenCalled();
  rejectAdmission({ error: { message: "Admission revoked" } });
  await expect(work).rejects.toThrow("Admission revoked");
  expect(checkpoint).not.toHaveBeenCalledWith("context_loaded");
  expect(gateway.request).not.toHaveBeenCalled();
});
