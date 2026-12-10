import { expect, it, vi } from "vitest";
import { liveAudioActivity, WorkerOutputGap } from "./live-audio-activity";
import { ConversationEnd } from "./conversation-end";

it("permits renewal during continuous microphone activity after output pauses", () => {
  const gap = new WorkerOutputGap();
  gap.observe("output", 1000);
  for (let at = 1100; at <= 5000; at += 100) gap.observe("input", at);
  expect(gap.quiet(2999)).toBe(false);
  expect(gap.quiet(3000)).toBe(true);
  const successor = new WorkerOutputGap();
  successor.restoreWorkerState(gap.exportWorkerState());
  expect(successor.quiet(2999)).toBe(false);
  successor.observe("output", 5000);
  expect(successor.quiet(6000)).toBe(false);
});

it("reads the SDK output delta field and ignores silent PCM during the closing gap", () => {
  const end = vi.fn();
  const closing = new ConversationEnd(end);
  const pcm = Buffer.alloc(960);
  for (let i = 0; i < pcm.length; i += 2) pcm.writeInt16LE(4000, i);
  const speech = {
    type: "session.output_audio.delta",
    delta: pcm.toString("base64"),
  };
  expect(liveAudioActivity(speech)).toBe(true);
  if (liveAudioActivity(speech)) closing.output(1000);
  closing.request(1500);
  for (let now = 1600; now <= 3600; now += 100) {
    const silent = {
      type: "session.output_audio.delta",
      delta: Buffer.alloc(960).toString("base64"),
    };
    if (liveAudioActivity(silent)) closing.output(now);
    closing.tick(false, true, now);
  }
  expect(end).toHaveBeenCalledOnce();
  expect(
    liveAudioActivity({
      type: "session.input_audio.append",
      audio: pcm.toString("base64"),
    }),
  ).toBe(true);
  expect(liveAudioActivity({ type: "session.output_audio.delta" })).toBe(false);
});
