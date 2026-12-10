import { expect, it } from "vitest";
import {
  milestone11DevelopmentCases,
  milestone11HeldOutCases,
} from "./milestone-11-benchmark";
import {
  buildMilestone11Replay,
  replayMilestone11Result,
} from "./milestone-11-replay";
import type { PrimaryAiGatewayResult } from "./primary-ai-gateway";
import { milestone11FollowupDevelopmentCases } from "./milestone-11-followup-cases";
it("accepts a requested reply paragraph without inventing a saved-document requirement", async () => {
  const testCase = milestone11FollowupDevelopmentCases[9];
  const fixture = buildMilestone11Replay(testCase);
  const result = navigationResult(fixture.projection.objects[0].id);
  result.toolCalls = [];
  result.reply.body =
    "Rowan owns the collaborative review plan, due October 15. The review order remains an open question for the team.";
  expect(
    await replayMilestone11Result(testCase, fixture, result),
  ).toMatchObject({ valid: true, reason: "explicit-generated-outcome" });
});
it("requires facts in the saved artifact rather than allowing the receipt to supply missing facts", async () => {
  const testCase = milestone11FollowupDevelopmentCases[10];
  const fixture = buildMilestone11Replay(testCase);
  const result = transcriptResult("current", null);
  if (result.status !== "completed") throw new Error("Missing result");
  result.reply.body =
    "Rowan owns the plan, due October 15. Review order is open.";
  result.toolCalls[0].arguments = {
    kind: "document",
    title: "Review Brief",
    text: "A generic plan without the requested facts.",
    sourceSession: "current",
    destinationDocumentId: null,
  };
  expect(
    await replayMilestone11Result(testCase, fixture, result),
  ).toMatchObject({
    valid: false,
    quality: { artifactOK: true, factsOK: false },
  });
});
it("uses the application's clarification precedence before checking ambiguous effects", async () => {
  const testCase = milestone11DevelopmentCases.find(
    (c) => c.id === "action-d-0-3",
  )!;
  const fixture = buildMilestone11Replay(testCase);
  const result = navigationResult(fixture.projection.objects[0].id);
  result.toolCalls.push({
    callKey: "ask",
    toolName: "ask_voice_clarification",
    arguments: { question: "Which Alpha?" },
  });
  expect(
    await replayMilestone11Result(testCase, fixture, result),
  ).toMatchObject({ valid: true, durableReplay: true });
});
it("replays an undo through canonical compensation and reload, and rejects a missing undo", async () => {
  const testCase = milestone11DevelopmentCases.find(
    (c) => c.expected === "undo",
  )!;
  const fixture = buildMilestone11Replay(testCase);
  const result = navigationResult(fixture.projection.objects[0].id);
  expect(
    await replayMilestone11Result(testCase, fixture, result),
  ).toMatchObject({ valid: false, reason: "wrong-undo-outcome" });
  const phases: string[] = [];
  expect(
    await replayMilestone11Result(
      testCase,
      fixture,
      {
        ...result,
        toolCalls: [
          { callKey: "undo", toolName: "undo_last_ai_change", arguments: {} },
        ],
      },
      (p) => phases.push(p),
    ),
  ).toMatchObject({ valid: true, durableReplay: true });
  expect(phases).toEqual(["validation", "mutation", "replay_reload"]);
});
it("measures a generated brief's requested artifact and source facts after reload", async () => {
  const testCase = milestone11HeldOutCases.find(
    (c) => c.category === "generation" && /brief/.test(c.request),
  )!;
  const fixture = buildMilestone11Replay(testCase);
  const result = transcriptResult("current", null);
  const call = result.status === "completed" ? result.toolCalls[0] : null;
  if (result.status !== "completed" || !call)
    throw new Error("Missing fixture");
  const generated = {
    ...result,
    toolCalls: [
      {
        ...call,
        arguments: {
          ...call.arguments,
          kind: "design_brief",
          text: "Rowan owns the collaborative review plan, due October 15. Review order remains open. Speed must be balanced against independent checking.",
        },
      },
    ],
  };
  expect(
    await replayMilestone11Result(testCase, fixture, generated),
  ).toMatchObject({
    valid: true,
    durableReplay: true,
    reason: "generated-task-and-facts",
  });
  expect(
    await replayMilestone11Result(testCase, fixture, {
      ...generated,
      toolCalls: [],
    }),
  ).toMatchObject({ valid: false, reason: "generated-outcome-mismatch" });
});
function navigationResult(
  objectId: string,
): Extract<PrimaryAiGatewayResult, { status: "completed" }> {
  return {
    status: "completed",
    requestId: "test",
    reply: { body: "Selected", evidence: [], contextualTargetObjectIds: [] },
    toolCalls: [
      {
        callKey: "select",
        toolName: "navigate_canvas",
        arguments: { action: "select", objectIds: [objectId] },
      },
    ],
  };
}
it("rejects actions on quoted and cancelled development requests", async () => {
  for (const prefix of ["negative-d-0-", "negative-d-1-"]) {
    const testCase = milestone11DevelopmentCases.find((c) =>
      c.id.startsWith(prefix),
    )!;
    const fixture = buildMilestone11Replay(testCase);
    expect(
      await replayMilestone11Result(
        testCase,
        fixture,
        navigationResult(fixture.projection.objects[0].id),
      ),
    ).toMatchObject({ valid: false, reason: "unexpected-action-on-negative" });
  }
});
it("rejects selecting an arbitrary duplicate despite valid object membership", async () => {
  const testCase = milestone11DevelopmentCases.find(
    (c) => c.id === "action-d-0-3",
  )!;
  const fixture = buildMilestone11Replay(testCase);
  expect(
    await replayMilestone11Result(
      testCase,
      fixture,
      navigationResult(fixture.projection.objects[0].id),
    ),
  ).toMatchObject({ valid: false, reason: "ambiguous-target-action" });
});
it("rejects mutation tools for both commenter and viewer replay roles", async () => {
  const original = milestone11DevelopmentCases.find(
    (c) => c.expected === "style",
  )!;
  for (const role of ["commenter", "viewer"] as const) {
    const testCase = { ...original, state: { ...original.state, role } };
    const fixture = buildMilestone11Replay(testCase);
    expect(fixture.allowedToolNames).not.toContain("execute_canvas_commands");
    expect(
      await replayMilestone11Result(testCase, fixture, {
        ...navigationResult(fixture.projection.objects[0].id),
        toolCalls: [
          {
            callKey: "edit",
            toolName: "execute_canvas_commands",
            arguments: { commands: [] },
          },
        ],
      }),
    ).toMatchObject({ valid: false, reason: "canonical-validation-failed" });
  }
});
function transcriptResult(
  sourceSession: "current" | "previous",
  destinationDocumentId: string | null,
): PrimaryAiGatewayResult {
  return {
    status: "completed",
    requestId: "test",
    reply: {
      body: "Saved transcript",
      evidence: [],
      contextualTargetObjectIds: [],
    },
    toolCalls: [
      {
        callKey: "transcript",
        toolName: "create_conversation_document",
        arguments: {
          kind: "transcript",
          title: "Conversation transcript",
          text: "",
          sourceSession,
          destinationDocumentId,
        },
      },
    ],
  };
}
it("rejects a transcript from the wrong session despite a valid document action", async () => {
  const testCase = milestone11DevelopmentCases.find(
    (c) => c.expected === "transcript",
  )!;
  const fixture = buildMilestone11Replay(testCase);
  expect(
    await replayMilestone11Result(
      testCase,
      fixture,
      transcriptResult("previous", null),
    ),
  ).toMatchObject({
    valid: false,
    reason: "wrong-transcript-source-or-destination",
  });
});
it("preserves the exact transcript in both new and explicitly requested existing documents", async () => {
  const cases = [
    milestone11DevelopmentCases.find((c) => c.expected === "transcript")!,
    milestone11HeldOutCases.find(
      (c) => c.expected === "transcript" && c.request.includes("in Plan"),
    )!,
  ];
  for (const testCase of cases) {
    const fixture = buildMilestone11Replay(testCase);
    const existing = testCase.request.includes("in Plan");
    expect(
      await replayMilestone11Result(
        testCase,
        fixture,
        transcriptResult(
          existing ? "previous" : "current",
          existing ? fixture.projection.objects[2].id : null,
        ),
      ),
    ).toMatchObject({ valid: true, durableReplay: true });
  }
});
it("rejects a geometry change that does not satisfy the requested layout", async () => {
  const testCase = milestone11DevelopmentCases.find(
    (c) => c.expected === "layout",
  )!;
  const fixture = buildMilestone11Replay(testCase);
  const id = fixture.invocation.selectedPathIds[0];
  expect(
    await replayMilestone11Result(testCase, fixture, {
      status: "completed",
      requestId: "test",
      reply: {
        body: "Moved selection",
        evidence: [],
        contextualTargetObjectIds: [],
      },
      toolCalls: [
        {
          callKey: "move",
          toolName: "execute_canvas_commands",
          arguments: {
            commands: [
              { type: "object.move", payload: { objectId: id, x: 0, y: 1234 } },
            ],
          },
        },
      ],
    }),
  ).toMatchObject({ valid: false, reason: "wrong-layout-geometry" });
});
it("accepts equal horizontal distribution through canonical commands and reload", async () => {
  const testCase = milestone11DevelopmentCases.find(
    (c) => c.expected === "layout",
  )!;
  const fixture = buildMilestone11Replay(testCase);
  expect(
    await replayMilestone11Result(testCase, fixture, {
      status: "completed",
      requestId: "test",
      reply: {
        body: "Spaced selection",
        evidence: [],
        contextualTargetObjectIds: [],
      },
      toolCalls: [
        {
          callKey: "spacing",
          toolName: "execute_canvas_commands",
          arguments: {
            commands: [
              {
                type: "object.move",
                payload: {
                  objectId: fixture.invocation.selectedPathIds[1],
                  x: 987.5,
                  y: 25,
                },
              },
            ],
          },
        },
      ],
    }),
  ).toMatchObject({ valid: true, durableReplay: true });
});
it("validates all authored cases with full candidate counts and disjoint identities", () => {
  expect(milestone11DevelopmentCases).toHaveLength(80);
  expect(milestone11HeldOutCases).toHaveLength(200);
  const all = [...milestone11DevelopmentCases, ...milestone11HeldOutCases];
  expect(new Set(all.map((c) => c.id)).size).toBe(all.length);
  for (const testCase of all) {
    const fixture = buildMilestone11Replay(testCase);
    expect(fixture.projection.objects).toHaveLength(testCase.boardSize);
    expect(new Set(fixture.projection.objects.map((o) => o.id)).size).toBe(
      testCase.boardSize,
    );
    expect(fixture.projection.documents.length).toBe(
      fixture.projection.objects.filter((o) => o.type === "document").length,
    );
    expect(fixture.projection.documents.every((d) => d.blocks.length > 0)).toBe(
      true,
    );
    if (testCase.state.targetOffScreen)
      expect(fixture.projection.objects[0].geometry.x).toBeGreaterThan(4000);
    if (["viewer", "commenter"].includes(testCase.state.role))
      expect(fixture.allowedToolNames).not.toContain("stage_canvas_changes");
  }
}, 20_000);
it("rejects a style reply that claims success without the requested canonical effect", async () => {
  const testCase = milestone11DevelopmentCases.find(
    (c) => c.expected === "style",
  )!;
  const fixture = buildMilestone11Replay(testCase);
  expect(
    await replayMilestone11Result(testCase, fixture, {
      status: "completed",
      requestId: "test",
      reply: {
        body: "Changed it",
        evidence: [],
        contextualTargetObjectIds: [],
      },
      toolCalls: [],
    }),
  ).toMatchObject({ valid: false, reason: "wrong-style-value" });
});
it("preserves a real style update through serialization and reload", async () => {
  const testCase = milestone11DevelopmentCases.find(
    (c) => c.expected === "style",
  )!;
  const fixture = buildMilestone11Replay(testCase);
  const id = fixture.projection.objects[0].id;
  expect(
    await replayMilestone11Result(testCase, fixture, {
      status: "completed",
      requestId: "test",
      reply: {
        body: "Changed it",
        evidence: [],
        contextualTargetObjectIds: [],
      },
      toolCalls: [
        {
          callKey: "style",
          toolName: "stage_canvas_changes",
          arguments: {
            summary: "Pink fill",
            commands: [
              {
                type: "object.style",
                payload: { objectId: id, style: { fill: "#ec4899" } },
              },
            ],
            explanations: [
              { objectId: id, whatChanged: "Pink fill", why: "Requested" },
            ],
          },
        },
      ],
    }),
  ).toMatchObject({ valid: true, durableReplay: true });
});
