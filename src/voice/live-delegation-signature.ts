import { createHmac } from "node:crypto";
import {
  nativeDecisionReceiptSchema,
  type NativeDecisionReceipt,
} from "./native-decisions-contract";
import {
  defaultLiveCanvasRequest,
  type LiveCanvasRequest,
} from "./live-delegation-contract";
export function liveDelegationSignature(
  key: string,
  sessionId: string,
  delegationId: string,
  request: LiveCanvasRequest = defaultLiveCanvasRequest,
  workerToken?: string,
  native?: NativeDecisionReceipt,
) {
  return createHmac("sha256", key)
    .update(
      JSON.stringify([
        "live-canvas-request-v2",
        sessionId,
        delegationId,
        request.kind,
        request.text,
        ...(workerToken ? [workerToken] : []),
        ...(native ? [nativeDecisionReceiptSchema.parse(native)] : []),
      ]),
    )
    .digest("hex");
}
