import { afterEach, expect, it, vi } from "vitest";
import { ConnectionRingback } from "./connection-ringback";
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
function audio(resume: () => Promise<void> = async () => {}) {
  const nodes: Array<{
    stop: ReturnType<typeof vi.fn>;
    start: ReturnType<typeof vi.fn>;
    disconnect: ReturnType<typeof vi.fn>;
  }> = [];
  const context = {
    currentTime: 0,
    destination: {},
    resume: vi.fn(resume),
    close: vi.fn(async () => {}),
    createGain: vi.fn(() => ({
      gain: { setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn() },
      connect: vi.fn(),
      disconnect: vi.fn(),
    })),
    createOscillator: vi.fn(() => {
      const n = {
        type: "",
        frequency: { value: 0 },
        onended: null,
        connect: vi.fn(),
        disconnect: vi.fn(),
        start: vi.fn(),
        stop: vi.fn(),
      };
      nodes.push(n);
      return n;
    }),
  };
  const factory = vi.fn(function () {
    return context;
  });
  vi.stubGlobal("AudioContext", factory);
  return { context, nodes, factory };
}
it("repeats softly and releases scheduled notes and timers on stop", async () => {
  vi.useFakeTimers();
  const a = audio();
  const tone = new ConnectionRingback();
  tone.start();
  tone.start();
  await Promise.resolve();
  expect(a.factory).toHaveBeenCalledOnce();
  expect(a.nodes).toHaveLength(4);
  for (const g of a.context.createGain.mock.results)
    expect(g.value.gain.linearRampToValueAtTime).toHaveBeenCalledWith(
      0.018,
      expect.any(Number),
    );
  vi.advanceTimersByTime(3600);
  expect(a.nodes).toHaveLength(8);
  tone.stop();
  expect(a.context.close).toHaveBeenCalledOnce();
  for (const n of a.nodes) expect(n.stop).toHaveBeenLastCalledWith();
  vi.advanceTimersByTime(10_000);
  expect(a.nodes).toHaveLength(8);
});
it("cannot begin playing after cancellation while audio resume is pending", async () => {
  let release!: () => void;
  const a = audio(
    () =>
      new Promise<void>((r) => {
        release = r;
      }),
  );
  const tone = new ConnectionRingback();
  tone.start();
  tone.stop();
  release();
  await Promise.resolve();
  expect(a.nodes).toHaveLength(0);
  expect(a.context.close).toHaveBeenCalledOnce();
});
it("fails silently when playback cannot be resumed", async () => {
  const a = audio(async () => {
    throw Error("blocked");
  });
  const tone = new ConnectionRingback();
  expect(() => tone.start()).not.toThrow();
  await Promise.resolve();
  await Promise.resolve();
  expect(a.context.close).toHaveBeenCalledOnce();
  expect(a.nodes).toHaveLength(0);
});
