// @vitest-environment node
import { expect, it, vi } from "vitest";
import { WorkerAccessCookies, sealWorkerAccess } from "./worker-access";
import { publishInstructionView } from "./view-broadcast";
import type { SupabaseClient } from "@supabase/supabase-js";
const id = "10000000-0000-4000-8000-000000000001";
it("accepts only fresh authenticated cookies for this session without exposing plaintext on the channel", () => {
  const worker = new WorkerAccessCookies("initial=old");
  const sealed = sealWorkerAccess("key", id, "access=renewed", 100_000);
  expect(JSON.stringify(sealed)).not.toContain("access=renewed");
  expect(worker.receive("wrong", id, sealed, 100_001)).toBe(false);
  expect(
    worker.receive(
      "key",
      "20000000-0000-4000-8000-000000000001",
      sealed,
      100_001,
    ),
  ).toBe(false);
  expect(worker.receive("key", id, sealed, 130_001)).toBe(false);
  expect(worker.receive("key", id, sealed, 94_999)).toBe(false);
  expect(
    worker.receive(
      "key",
      id,
      { ...sealed, tag: "AAAAAAAAAAAAAAAAAAAAAA==" },
      100_001,
    ),
  ).toBe(false);
  expect(worker.cookie).toBe("initial=old");
  expect(worker.receive("key", id, sealed, 100_001)).toBe(true);
  expect(worker.cookie).toBe("access=renewed");
  expect(worker.receive("key", id, sealed, 100_002)).toBe(false);
  const next = new WorkerAccessCookies("initial=old");
  next.restoreWorkerState(worker.exportWorkerState());
  expect(next.cookie).toBe("access=renewed");
  expect(
    next.receive(
      "key",
      id,
      sealWorkerAccess("key", id, "access=newer", 100_010),
      100_011,
    ),
  ).toBe(true);
  next.restoreWorkerState(worker.exportWorkerState());
  expect(next.cookie).toBe("access=newer");
});
it("publishes credentials encrypted on the service channel separately from visible view data", async () => {
  const httpSend = vi.fn(async () => ({ success: true }));
  const removeChannel = vi.fn(async () => {});
  const db = {
    channel: vi.fn(() => ({ httpSend })),
    removeChannel,
  } as unknown as SupabaseClient;
  const view = {
    frame: { x: 0, y: 0, width: 100, height: 100, sceneId: null },
    revision: 1,
    sourceSequence: 1,
    fullyVisibleNoteIds: [],
    legacyNoteCandidateIds: [],
    complete: true,
  };
  await publishInstructionView(db, "key", id, view, {
    cookie: "private=secret",
    at: 100_000,
  });
  expect(db.channel).toHaveBeenCalledWith(`voice-view:${id}`, {
    config: { private: true },
  });
  expect(httpSend.mock.calls).toHaveLength(2);
  const calls = httpSend.mock.calls as unknown as [string, unknown][];
  expect(calls[0][0]).toBe("view");
  expect(calls[1][0]).toBe("access");
  expect(JSON.stringify(calls)).not.toContain("private=secret");
  const worker = new WorkerAccessCookies("");
  expect(worker.receive("key", id, calls[1][1], 100_001)).toBe(true);
  expect(worker.cookie).toBe("private=secret");
  expect(removeChannel).toHaveBeenCalledOnce();
});
