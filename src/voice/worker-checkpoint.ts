import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
} from "node:crypto";
import { gzipSync, gunzipSync } from "node:zlib";
import { z } from "zod";
export const WORKER_CHECKPOINT_MAX_PLAINTEXT = 16_000_000;
const MAX_CIPHERTEXT = 2_000_000;
const PART_SIZE = 120_000;
const MAX_PARTS = Math.ceil(MAX_CIPHERTEXT / PART_SIZE);
const envelope = z.strictObject({
  v: z.literal(1),
  session: z.uuid(),
  from: z.uuid(),
  to: z.uuid(),
  boundary: z.string().min(1).max(100),
  at: z.number().int(),
  iv: z.string().length(16),
  tag: z.string().length(24),
  data: z.string().max(MAX_CIPHERTEXT),
});
export type WorkerEnvelope = z.infer<typeof envelope>;
function aad(
  e: Pick<WorkerEnvelope, "session" | "from" | "to" | "boundary" | "at">,
) {
  return Buffer.from(
    JSON.stringify([
      "voice-worker-checkpoint-v1",
      e.session,
      e.from,
      e.to,
      e.boundary,
      e.at,
    ]),
  );
}
function encryptionKey(key: string) {
  return createHmac("sha256", key)
    .update("voice-worker-state-encryption-v1")
    .digest();
}
export function sealWorkerCheckpoint(
  key: string,
  meta: Pick<WorkerEnvelope, "session" | "from" | "to" | "boundary">,
  state: unknown,
  now = Date.now(),
): WorkerEnvelope {
  const plaintext = Buffer.from(JSON.stringify(state));
  if (plaintext.length > WORKER_CHECKPOINT_MAX_PLAINTEXT)
    throw new Error("Worker checkpoint too large");
  const iv = randomBytes(12);
  const header = { ...meta, at: now };
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(key), iv);
  cipher.setAAD(aad(header));
  const data = Buffer.concat([
    cipher.update(gzipSync(plaintext)),
    cipher.final(),
  ]).toString("base64");
  return envelope.parse({
    v: 1,
    ...header,
    iv: iv.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
    data,
  });
}
export function openWorkerCheckpoint(
  key: string,
  value: unknown,
  expected: { session: string; from: string; to: string },
  now = Date.now(),
): { envelope: WorkerEnvelope; state: unknown } {
  const e = envelope.parse(value);
  if (
    e.session !== expected.session ||
    e.from !== expected.from ||
    e.to !== expected.to ||
    now - e.at > 30_000 ||
    e.at - now > 5_000
  )
    throw new Error("Invalid worker checkpoint recipient or age");
  const decipher = createDecipheriv(
    "aes-256-gcm",
    encryptionKey(key),
    Buffer.from(e.iv, "base64"),
  );
  decipher.setAAD(aad(e));
  decipher.setAuthTag(Buffer.from(e.tag, "base64"));
  const compressed = Buffer.concat([
    decipher.update(Buffer.from(e.data, "base64")),
    decipher.final(),
  ]);
  return {
    envelope: e,
    state: JSON.parse(
      gunzipSync(compressed, {
        maxOutputLength: WORKER_CHECKPOINT_MAX_PLAINTEXT,
      }).toString("utf8"),
    ),
  };
}
const partSchema = envelope.omit({ data: true }).extend({
  index: z
    .number()
    .int()
    .min(0)
    .max(MAX_PARTS - 1),
  count: z.number().int().min(1).max(MAX_PARTS),
  part: z.string().min(1).max(PART_SIZE),
});
/** Split only ciphertext. Each message stays below the smallest broadcast plan limit. */
export function workerCheckpointParts(value: WorkerEnvelope) {
  const { data, ...header } = envelope.parse(value);
  const count = Math.ceil(data.length / PART_SIZE);
  return Array.from({ length: count }, (_, index) => ({
    ...header,
    index,
    count,
    part: data.slice(index * PART_SIZE, (index + 1) * PART_SIZE),
  }));
}
export class WorkerCheckpointAssembly {
  private header?: string;
  private parts = new Map<number, string>();
  private bytes = 0;
  constructor(
    private expected: { session: string; from: string; to: string },
  ) {}
  accept(payload: unknown, now = Date.now()): WorkerEnvelope | undefined {
    const { index, count, part, ...header } = partSchema.parse(payload);
    if (
      header.session !== this.expected.session ||
      header.from !== this.expected.from ||
      header.to !== this.expected.to ||
      now - header.at > 30_000 ||
      header.at - now > 5000 ||
      index >= count
    )
      throw new Error("Invalid checkpoint part recipient or age");
    const identity = JSON.stringify({ ...header, count });
    if (this.header && this.header !== identity)
      throw new Error("Mixed checkpoint parts");
    this.header = identity;
    const previous = this.parts.get(index);
    if (previous !== undefined && previous !== part)
      throw new Error("Conflicting checkpoint part");
    if (previous === undefined) {
      if (this.bytes + part.length > MAX_CIPHERTEXT)
        throw new Error("Checkpoint assembly too large");
      this.parts.set(index, part);
      this.bytes += part.length;
    }
    if (this.parts.size !== count) return;
    return envelope.parse({
      ...header,
      data: Array.from({ length: count }, (_, i) => this.parts.get(i)!).join(
        "",
      ),
    });
  }
}
export function checkpointReceipt(key: string, e: WorkerEnvelope) {
  return createHmac("sha256", key)
    .update(aad(e))
    .update(createHash("sha256").update(e.data).digest())
    .digest("hex");
}
export function workerInvocationSignature(
  key: string,
  id: string,
  token: string,
  previous: string,
) {
  return createHmac("sha256", key)
    .update(JSON.stringify(["voice-worker-invoke-v1", id, token, previous]))
    .digest("hex");
}
