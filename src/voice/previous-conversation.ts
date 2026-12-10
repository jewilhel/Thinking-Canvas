import {
  sessionInstructionsSchema,
  type SessionInstructions,
} from "./session-instructions";
import { z } from "zod";
import {
  nativeCanvasSnapshotSchema,
  type NativeCanvasSnapshot,
} from "./native-decisions-contract";

/** Volatile, user-supplied source material. Never replay it as action authority. */
export const previousConversationSchema = z.strictObject({
  id: z.uuid(),
  startedAt: z.string().datetime(),
  text: z.string().min(1).max(100_000),
  gaps: z.array(z.string().max(500)).max(25),
});
export type PreviousConversation = z.infer<typeof previousConversationSchema>;
export function supervisorSignatureInput(
  id: string,
  previous?: PreviousConversation,
  instructions?: SessionInstructions,
  native?: NativeCanvasSnapshot,
) {
  return `voice-supervisor:${id}${previous ? `:${JSON.stringify(previous)}` : ""}${instructions ? `:instructions:${JSON.stringify(sessionInstructionsSchema.parse(instructions))}` : ""}${native ? `:native:${JSON.stringify(nativeCanvasSnapshotSchema.parse(native))}` : ""}`;
}
