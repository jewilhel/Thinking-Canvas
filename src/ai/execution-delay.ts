import { throwIfAiRunAborted } from "./run-deadline";
/** Legacy A presentation delay retained only for controlled comparisons. */
export async function waitForAiPresentationDelay(
  delay: number,
  signal?: AbortSignal,
) {
  throwIfAiRunAborted(signal);
  if (delay === 0) return;
  await new Promise<void>((resolve, reject) => {
    const abort = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      reject(
        signal?.reason ??
          new DOMException("The AI run was cancelled.", "AbortError"),
      );
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", abort);
      resolve();
    }, delay);
    signal?.addEventListener("abort", abort, { once: true });
  });
}
