import { expect, it, vi } from "vitest";
import { waitForAiPresentationDelay } from "./execution-delay";
it("optimized execution has no artificial wait and still rejects prior cancellation", async () => {
  await expect(waitForAiPresentationDelay(0)).resolves.toBeUndefined();
  const controller = new AbortController();
  controller.abort();
  await expect(
    waitForAiPresentationDelay(0, controller.signal),
  ).rejects.toThrow();
});
it("legacy delay remains cancellable and removes its listener", async () => {
  const controller = new AbortController();
  const remove = vi.spyOn(controller.signal, "removeEventListener");
  const pending = waitForAiPresentationDelay(1200, controller.signal);
  controller.abort();
  await expect(pending).rejects.toThrow();
  expect(remove).toHaveBeenCalled();
});
