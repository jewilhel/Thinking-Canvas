import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  randomBytes,
} from "node:crypto";
import { z } from "zod";
const cookie = z.string().max(32_000);
const stateSchema = z.strictObject({
  cookie,
  at: z.number().int().nonnegative(),
});
const envelope = z.strictObject({
  session: z.uuid(),
  at: z.number().int(),
  iv: z.string().length(16),
  tag: z.string().length(24),
  data: z.string().max(43_000),
});
function keyBytes(key: string) {
  return createHmac("sha256", key).update("voice-access-refresh-v1").digest();
}
function aad(session: string, at: number) {
  return Buffer.from(JSON.stringify(["voice-access-refresh-v1", session, at]));
}
/** Service-only ephemeral credentials; never persist or include in browser responses. */
export function sealWorkerAccess(
  key: string,
  session: string,
  value: string,
  at = Date.now(),
) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", keyBytes(key), iv);
  cipher.setAAD(aad(session, at));
  const data = Buffer.concat([
    cipher.update(cookie.parse(value), "utf8"),
    cipher.final(),
  ]);
  return envelope.parse({
    session,
    at,
    iv: iv.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
    data: data.toString("base64"),
  });
}
export class WorkerAccessCookies {
  private state: z.infer<typeof stateSchema>;
  constructor(initial: string) {
    this.state = { cookie: initial, at: 0 };
  }
  get cookie() {
    return this.state.cookie;
  }
  receive(key: string, session: string, payload: unknown, now = Date.now()) {
    try {
      const e = envelope.parse(payload);
      if (
        e.session !== session ||
        e.at <= this.state.at ||
        now - e.at > 30_000 ||
        e.at - now > 5000
      )
        return false;
      const decipher = createDecipheriv(
        "aes-256-gcm",
        keyBytes(key),
        Buffer.from(e.iv, "base64"),
      );
      decipher.setAAD(aad(e.session, e.at));
      decipher.setAuthTag(Buffer.from(e.tag, "base64"));
      const value = Buffer.concat([
        decipher.update(Buffer.from(e.data, "base64")),
        decipher.final(),
      ]).toString("utf8");
      this.state = stateSchema.parse({ cookie: value, at: e.at });
      return true;
    } catch {
      return false;
    }
  }
  exportWorkerState() {
    return { ...this.state };
  }
  restoreWorkerState(value: unknown) {
    const next = stateSchema.parse(value);
    if (next.at > this.state.at) this.state = next;
  }
}
