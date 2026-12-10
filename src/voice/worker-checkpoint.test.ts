// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  checkpointReceipt,
  openWorkerCheckpoint,
  sealWorkerCheckpoint,
  workerInvocationSignature,
  WORKER_CHECKPOINT_MAX_PLAINTEXT,
  WorkerCheckpointAssembly,
  workerCheckpointParts,
} from "./worker-checkpoint";
import { randomUUID } from "node:crypto";
import { LiveTranscript } from "./live-transcript";
const key = "test-key",
  meta = {
    session: "10000000-0000-4000-8000-000000000001",
    from: "20000000-0000-4000-8000-000000000001",
    to: "30000000-0000-4000-8000-000000000001",
    boundary: "boundary-1",
  };
describe("ephemeral worker checkpoints", () => {
  it("encrypts private context and binds the recipient, source, boundary and age", () => {
    const state = {
      privateWords: "private conversation and script",
      queued: [1, 2],
    };
    const e = sealWorkerCheckpoint(key, meta, state, 10000);
    expect(JSON.stringify(e)).not.toContain(state.privateWords);
    expect(openWorkerCheckpoint(key, e, meta, 11000).state).toEqual(state);
    expect(() =>
      openWorkerCheckpoint(key, e, { ...meta, to: meta.from }, 11000),
    ).toThrow();
    expect(() =>
      openWorkerCheckpoint(key, e, { ...meta, session: meta.to }, 11000),
    ).toThrow();
    expect(() => openWorkerCheckpoint(key, e, meta, 41001)).toThrow();
    expect(() =>
      openWorkerCheckpoint(key, { ...e, boundary: "forged" }, meta, 11000),
    ).toThrow();
    expect(() => openWorkerCheckpoint("wrong", e, meta, 11000)).toThrow();
  });
  it("rejects tampering and oversized plaintext, and authenticates exact receipts", () => {
    const e = sealWorkerCheckpoint(key, meta, { words: "some context" }, 10000);
    expect(() =>
      openWorkerCheckpoint(
        key,
        { ...e, tag: "AAAAAAAAAAAAAAAAAAAAAAAA" },
        meta,
        11000,
      ),
    ).toThrow();
    expect(checkpointReceipt(key, e)).not.toBe(
      checkpointReceipt(key, { ...e, data: e.data + "A" }),
    );
    expect(() =>
      sealWorkerCheckpoint(key, meta, {
        text: "x".repeat(WORKER_CHECKPOINT_MAX_PLAINTEXT + 1),
      }),
    ).toThrow();
  });
  it("transfers a full retained long conversation losslessly across bounded ciphertext parts", () => {
    const transcript = new LiveTranscript();
    for (let i = 0; i < 20_000; i++)
      transcript.append(
        {
          type:
            i % 2
              ? "session.input_transcript.delta"
              : "session.output_transcript.delta",
          event_id: randomUUID(),
          delta: "hello",
          start_ms: i * 100,
          end_ms: i * 100 + 99,
        },
        "live",
        0,
      );
    const snapshot = transcript.exportWorkerState();
    const state = {
      owner: { transcript: snapshot },
      ending: { transcript: snapshot },
    };
    expect(Buffer.byteLength(JSON.stringify(state))).toBeGreaterThan(1_000_000);
    const sealed = sealWorkerCheckpoint(key, meta, state, 10000);
    expect(sealed.data.length).toBeGreaterThan(190_000);
    const parts = workerCheckpointParts(sealed);
    expect(parts.length).toBeGreaterThan(1);
    expect(
      parts.every((p) => Buffer.byteLength(JSON.stringify(p)) < 128_000),
    ).toBe(true);
    const assembly = new WorkerCheckpointAssembly(meta);
    const last = parts[0];
    for (const part of parts.slice(1).reverse())
      expect(assembly.accept(part, 11000)).toBeUndefined();
    expect(assembly.accept(parts[1], 11000)).toBeUndefined(); // duplicate, still missing first
    const restored = assembly.accept(last, 11000)!;
    expect(checkpointReceipt(key, restored)).toBe(
      checkpointReceipt(key, sealed),
    );
    expect(openWorkerCheckpoint(key, restored, meta, 11000).state).toEqual(
      state,
    );
  }, 30_000); // Large lossless-retention fixture also runs on shared CI CPUs.
  it("rejects foreign, stale, mixed and conflicting parts before decrypting", () => {
    const parts = workerCheckpointParts(
      sealWorkerCheckpoint(key, meta, { x: "value" }, 10000),
    );
    const assembly = new WorkerCheckpointAssembly(meta);
    expect(() =>
      assembly.accept({ ...parts[0], to: meta.from }, 11000),
    ).toThrow();
    expect(() => assembly.accept(parts[0], 41000)).toThrow();
    assembly.accept(parts[0], 11000);
    expect(() =>
      assembly.accept({ ...parts[0], boundary: "other" }, 11000),
    ).toThrow();
    expect(() =>
      assembly.accept({ ...parts[0], part: "tampered" }, 11000),
    ).toThrow();
    expect(() =>
      assembly.accept({ ...parts[0], count: 10000 }, 11000),
    ).toThrow();
  });
  it("separates invocation signatures by session, source and recipient", () => {
    const s = workerInvocationSignature(key, meta.session, meta.to, meta.from);
    expect(s).not.toBe(
      workerInvocationSignature(key, meta.session, meta.from, meta.to),
    );
    expect(s).not.toBe(
      workerInvocationSignature(key, meta.to, meta.to, meta.from),
    );
  });
});
