import "server-only";
import { createClient } from "@/lib/supabase/server";
import {
  listCanvasObjectsV2,
  projectCanvasCompositions,
} from "@/canvas/canvas-document";
import { postgresByteaToBytes } from "@/collaboration/canvas-document";
import { buildCompactedSnapshot } from "@/collaboration/persistence";
import {
  instructionReferences,
  scopeInstructionReferences,
  sessionInstructionsSchema,
} from "./session-instructions";
import { instructionView, type VoiceCanvasView } from "./canvas-view";
import type { LiveSettings } from "./live-protocol";
export async function loadSessionInstructions(
  canvasId: string,
  settings: LiveSettings,
  frame?: VoiceCanvasView,
  revision = 0,
) {
  const db = await createClient();
  const [snapshot, head] = await Promise.all([
    db
      .from("canvas_snapshots")
      .select("version,last_sequence,state,state_hash")
      .eq("canvas_id", canvasId)
      .order("version", { ascending: false })
      .limit(1)
      .maybeSingle(),
    db
      .from("canvas_updates")
      .select("sequence")
      .eq("canvas_id", canvasId)
      .order("sequence", { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);
  if (snapshot.error || head.error)
    throw new Error("Voice instruction sources unavailable");
  const updates: Array<{ sequence: number; update_data: string }> = [];
  let through = snapshot.data?.last_sequence ?? 0;
  const target = Math.max(through, head.data?.sequence ?? 0);
  while (through < target) {
    if (updates.length >= 10000)
      throw new Error("Voice instruction source exceeds load limit");
    const page = await db
      .from("canvas_updates")
      .select("sequence,update_data")
      .eq("canvas_id", canvasId)
      .gt("sequence", through)
      .lte("sequence", target)
      .order("sequence", { ascending: true })
      .limit(500);
    if (page.error || !page.data?.length)
      throw new Error("Voice instruction source is incomplete");
    for (const row of page.data) {
      if (row.sequence !== through + 1)
        throw new Error("Voice instruction source is incomplete");
      updates.push(row);
      through = row.sequence;
    }
  }
  const compacted = await buildCompactedSnapshot(
    snapshot.data
      ? {
          version: snapshot.data.version,
          lastSequence: snapshot.data.last_sequence,
          state: postgresByteaToBytes(snapshot.data.state),
          stateHash: snapshot.data.state_hash,
        }
      : null,
    updates.map((row) => ({
      sequence: row.sequence,
      update: postgresByteaToBytes(row.update_data),
    })),
  );
  try {
    const objects = projectCanvasCompositions(
      listCanvasObjectsV2(compacted.document),
    );
    const view = frame
      ? instructionView(objects, frame, revision, compacted.lastSequence)
      : null;
    const eligible = new Set(view?.fullyVisibleNoteIds ?? []);
    return scopeInstructionReferences(
      sessionInstructionsSchema.parse({
        greeting: settings.greeting,
        instructions: settings.instructions,
        goodbye: settings.goodbye,
        ...instructionReferences(
          objects
            .filter((object) => !view || eligible.has(object.id))
            .map((object) => ({
              id: object.id,
              type: object.type,
              text: "text" in object ? object.text : undefined,
            })),
        ),
        sequence: compacted.lastSequence,
        view,
      }),
    );
  } finally {
    compacted.document.destroy();
  }
}
