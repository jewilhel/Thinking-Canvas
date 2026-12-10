import { expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { NativeDecisionsGateway } from "./native-decisions-gateway";
import {
  nativeCanvasQuestions,
  type NativeDecisionReceipt,
} from "@/voice/native-decisions-contract";
import { invocation, projection, ids } from "./jev-test-fixture";
import { canvasColorPairs } from "@/components/canvas/canvas-colors";
import type { PrimaryAiGateway } from "./primary-ai-gateway";
function setup(overrides: Record<string, string> = {}) {
  const snapshot = {
    sequence: 1,
    viewRevision: 1,
    selectedIds: [ids.object],
    previousTargetIds: [],
    candidates: [{ id: ids.object, label: projection.objects[0].summary }],
  };
  const values = {
    action: "style",
    reference: "singular",
    target: "none",
    color: "Blue",
    ...overrides,
  };
  if (["palette", "fill", "outline"].includes(values.action))
    values.action = "style";
  const receipt: NativeDecisionReceipt = {
    snapshot,
    stale: false,
    outcome: "completed",
    requestOffsetMs: 1000,
    decision: {
      model: "gpt-6-luna",
      usage: { input_tokens: 135, output_tokens: 0 },
      answers: nativeCanvasQuestions(snapshot).map((q) =>
        q.type === "predicate"
          ? {
              name: q.name,
              type: q.type,
              probability:
                q.name === "complete" ||
                (q.name === "fillOnly" && overrides.action === "fill") ||
                (q.name === "outlineOnly" && overrides.action === "outline")
                  ? 1
                  : 0,
            }
          : {
              name: q.name,
              type: q.type,
              choice: values[q.name as keyof typeof values],
              confidence: 1,
              probabilities: q.choices.map((c) => ({
                value: c.value,
                probability:
                  c.value === values[q.name as keyof typeof values] ? 1 : 0,
              })),
            },
      ),
    },
  };
  const fallback = {
    request: vi.fn().mockResolvedValue({
      status: "failed",
      requestId: "fallback",
      errorCode: "fixture",
    }),
  } satisfies PrimaryAiGateway;
  const input: Parameters<PrimaryAiGateway["request"]>[0] = {
    invocation: {
      ...invocation,
      authority: "trusted_editor",
      selectedPathIds: [ids.object],
      instruction: "Make it blue",
    },
    projection: structuredClone(projection),
    allowedToolNames: [
      "stage_canvas_changes",
      "navigate_canvas",
      "undo_last_ai_change",
      "ask_voice_clarification",
    ],
  };
  return {
    receipt,
    fallback,
    input,
    gateway: new NativeDecisionsGateway(fallback, receipt),
  };
}
it("constructs paired palette changes through existing executor tools without another model call", async () => {
  const { gateway, input, fallback } = setup();
  const r = await gateway.request(input);
  expect(r.status).toBe("completed");
  if (r.status !== "completed") return;
  expect(r.toolCalls[0]).toMatchObject({
    toolName: "stage_canvas_changes",
    arguments: {
      commands: [
        {
          type: "object.style",
          payload: {
            objectId: ids.object,
            style: {
              fill: canvasColorPairs.find((c) => c.name === "Blue")!.fill,
              outline: canvasColorPairs.find((c) => c.name === "Blue")!.outline,
            },
          },
        },
      ],
    },
  });
  expect(r.spokenConfirmationRequired).toBe(false);
  expect(fallback.request).not.toHaveBeenCalled();
});
it.each(["select", "undo", "fill", "outline"])(
  "maps %s into canonical tools",
  async (action) => {
    const s = setup({ action });
    const r = await s.gateway.request(s.input);
    expect(r.status).toBe("completed");
    expect(s.fallback.request).not.toHaveBeenCalled();
  },
);
it("applies a plural selected target to every current selected shape", async () => {
  const s = setup({ reference: "plural" });
  const id = "00000000-0000-4000-8000-000000000007";
  s.input.projection.objects.push({ ...s.input.projection.objects[0], id });
  s.input.invocation.selectedPathIds.push(id);
  s.receipt.snapshot.selectedIds.push(id);
  const r = await s.gateway.request(s.input);
  expect(
    r.status === "completed" && r.toolCalls[0].arguments.commands,
  ).toHaveLength(2);
});
it.each(["stale", "changedSelection", "deletedTarget"])(
  "clarifies %s instead of mutating",
  async (kind) => {
    const s = setup();
    if (kind === "stale") s.receipt.stale = true;
    if (kind === "changedSelection") s.input.invocation.selectedPathIds = [];
    if (kind === "deletedTarget") s.input.projection.objects = [];
    const r = await s.gateway.request(s.input);
    expect(r.status === "completed" && r.toolCalls[0].toolName).toBe(
      "ask_voice_clarification",
    );
    expect(s.fallback.request).not.toHaveBeenCalled();
  },
);
it.each([
  "unavailable",
  "incomplete",
  "badDistribution",
  "lowConfidence",
  "unsupported",
  "disallowed",
])("preserves full input for %s Responses fallback", async (kind) => {
  const s = setup();
  if (kind === "unavailable") s.receipt.outcome = "unavailable";
  if (kind === "incomplete") s.receipt.decision!.answers = [];
  if (kind === "badDistribution")
    s.receipt.decision!.answers.find(
      (a) => a.name === "action",
    )!.probabilities = [];
  if (kind === "lowConfidence")
    s.receipt.decision!.answers.find((a) => a.name === "action")!.confidence =
      0.4;
  if (kind === "unsupported")
    s.receipt.decision!.answers.find((a) => a.name === "action")!.choice =
      "none";
  if (kind === "disallowed") s.input.allowedToolNames = [];
  await s.gateway.request(s.input);
  expect(s.fallback.request).toHaveBeenCalledExactlyOnceWith(s.input);
});
it("never starts work after cancellation", async () => {
  const s = setup();
  s.input.signal = AbortSignal.abort();
  await expect(s.gateway.request(s.input)).rejects.toBeDefined();
  expect(s.fallback.request).not.toHaveBeenCalled();
});
it("resolves a named target without requiring selection and refuses a renamed target", async () => {
  const s = setup({ reference: "candidate", target: ids.object });
  s.receipt.snapshot.selectedIds = [];
  s.input.invocation.selectedPathIds = [];
  expect((await s.gateway.request(s.input)).status).toBe("completed");
  s.input.projection.objects[0].summary = "Different note";
  const r = await s.gateway.request(s.input);
  expect(r.status === "completed" && r.toolCalls[0].toolName).toBe(
    "ask_voice_clarification",
  );
});
it("honors a disabled native action capability", async () => {
  const s = setup();
  const { parseDecisionsEnvironment } = await import("./decisions-config");
  await new NativeDecisionsGateway(
    s.fallback,
    s.receipt,
    undefined,
    parseDecisionsEnvironment({}),
  ).request(s.input);
  expect(s.fallback.request).toHaveBeenCalledExactlyOnceWith(s.input);
});
it("requires previous-object references to agree with the current conversation", async () => {
  const s = setup({ reference: "singular" });
  s.receipt.snapshot.selectedIds = [];
  s.receipt.snapshot.previousTargetIds = [ids.object];
  s.input.invocation.selectedPathIds = [];
  const gateway = new NativeDecisionsGateway(
    s.fallback,
    s.receipt,
    undefined,
    undefined,
    JSON.stringify({
      conversationalTargetIds: [],
      previouslyHandledThroughMs: 0,
      fragments: [
        { speaker: "user", text: "Make it blue", startMs: 100, endMs: 900 },
      ],
    }),
  );
  const r = await gateway.request(s.input);
  expect(r.status === "completed" && r.toolCalls[0].toolName).toBe(
    "ask_voice_clarification",
  );
});

it.each(["laterCorrection", "noFreshSpeech"])(
  "never executes an old native decision with %s",
  async (kind) => {
    const s = setup();
    const context = {
      previouslyHandledThroughMs: kind === "noFreshSpeech" ? 2000 : 0,
      fragments: [
        { speaker: "user", text: "Make it blue", startMs: 100, endMs: 900 },
        ...(kind === "laterCorrection"
          ? [
              {
                speaker: "user",
                text: "Actually, cancel that",
                startMs: 1100,
                endMs: 1200,
              },
            ]
          : []),
      ],
    };
    const gateway = new NativeDecisionsGateway(
      s.fallback,
      s.receipt,
      undefined,
      undefined,
      JSON.stringify(context),
    );
    await gateway.request(s.input);
    expect(s.fallback.request).toHaveBeenCalledExactlyOnceWith(s.input);
  },
);
it.each(["fill", "outline"])(
  "changes only the explicitly requested %s surface",
  async (action) => {
    const s = setup({ action });
    const r = await s.gateway.request(s.input);
    expect(r.status).toBe("completed");
    if (r.status !== "completed") return;
    const args = r.toolCalls[0].arguments as {
      commands: Array<{ payload: { style: Record<string, string> } }>;
    };
    expect(Object.keys(args.commands[0].payload.style)).toEqual([action]);
  },
);
it("does not treat uncertain or conflicting surface instructions as a paired palette change", async () => {
  const s = setup();
  s.receipt.decision!.answers.find((a) => a.name === "fillOnly")!.probability =
    0.5;
  await s.gateway.request(s.input);
  expect(s.fallback.request).toHaveBeenCalledOnce();
});

it("uses current selection ahead of a different previous target", async () => {
  const s = setup();
  s.receipt.snapshot.previousTargetIds = [ids.run];
  const r = await s.gateway.request(s.input);
  expect(r.status === "completed" && r.reply.contextualTargetObjectIds).toEqual(
    [ids.object],
  );
  expect(s.fallback.request).not.toHaveBeenCalled();
});
it("uses a verified prior singular target when selection is empty", async () => {
  const s = setup();
  s.receipt.snapshot.selectedIds = [];
  s.receipt.snapshot.previousTargetIds = [ids.object];
  s.input.invocation.selectedPathIds = [];
  const gateway = new NativeDecisionsGateway(
    s.fallback,
    s.receipt,
    undefined,
    undefined,
    JSON.stringify({
      conversationalTargetIds: [ids.object],
      previouslyHandledThroughMs: 0,
      fragments: [
        { speaker: "user", text: "Make it blue", startMs: 100, endMs: 900 },
      ],
    }),
  );
  const r = await gateway.request(s.input);
  expect(r.status === "completed" && r.reply.contextualTargetObjectIds).toEqual(
    [ids.object],
  );
  expect(s.fallback.request).not.toHaveBeenCalled();
});
it.each(["singular", "plural", "implicit"])(
  "does not invent a target for unresolved %s",
  async (reference) => {
    const s = setup({ reference });
    s.receipt.snapshot.selectedIds = [];
    s.input.invocation.selectedPathIds = [];
    s.receipt.snapshot.previousTargetIds =
      reference === "singular" ? [ids.object, ids.run] : [ids.object];
    await s.gateway.request(s.input);
    expect(s.fallback.request).toHaveBeenCalledExactlyOnceWith(s.input);
  },
);
it("does not apply singular it to a selected group", async () => {
  const s = setup();
  s.receipt.snapshot.selectedIds.push(ids.run);
  s.input.invocation.selectedPathIds.push(ids.run);
  await s.gateway.request(s.input);
  expect(s.fallback.request).toHaveBeenCalledExactlyOnceWith(s.input);
});
it("does not bypass uncertain reference language even with a single selected object", async () => {
  const s = setup();
  s.receipt.decision!.answers.find((a) => a.name === "reference")!.confidence =
    0.5;
  await s.gateway.request(s.input);
  expect(s.fallback.request).toHaveBeenCalledExactlyOnceWith(s.input);
});
it("an omitted target uses a single selected object", async () => {
  const s = setup({ reference: "implicit" });
  const r = await s.gateway.request(s.input);
  expect(r.status === "completed" && r.reply.contextualTargetObjectIds).toEqual(
    [ids.object],
  );
  expect(s.fallback.request).not.toHaveBeenCalled();
});

it("an explicitly named target overrides a different current selection", async () => {
  const s = setup({ reference: "candidate", target: ids.object });
  s.receipt.snapshot.selectedIds = [ids.run];
  s.input.invocation.selectedPathIds = [ids.run];
  s.input.projection.objects.push({
    ...s.input.projection.objects[0],
    id: ids.run,
  });
  const r = await s.gateway.request(s.input);
  expect(r.status === "completed" && r.reply.contextualTargetObjectIds).toEqual(
    [ids.object],
  );
  expect(s.fallback.request).not.toHaveBeenCalled();
});

it("logs bounded scores without participant text, candidate IDs, labels or palette names", async () => {
  const s = setup();
  s.receipt.snapshot.candidates[0].label = "PRIVATE LABEL";
  s.input.invocation.instruction = "PRIVATE SPEECH";
  s.receipt.decision!.answers.find((a) => a.name === "reference")!.confidence =
    0.89;
  const diagnostic = vi.fn();
  await new NativeDecisionsGateway(s.fallback, s.receipt, diagnostic).request(
    s.input,
  );
  const scores = diagnostic.mock.calls.find(
    (c) => c[0] === "native_answer_scores",
  )?.[1];
  expect(scores).toMatchObject({
    threshold: 0.95,
    selectedCount: 1,
    previousTargetCount: 0,
    selectionMatches: true,
  });
  expect(
    scores.questions.find((q: { name: string }) => q.name === "reference"),
  ).toMatchObject({
    confidence: 0.89,
    chosenProbability: 1,
    category: "singular",
  });
  const log = JSON.stringify(diagnostic.mock.calls);
  for (const secret of [ids.object, "PRIVATE LABEL", "PRIVATE SPEECH", "Blue"])
    expect(log).not.toContain(secret);
  expect(s.fallback.request).toHaveBeenCalledExactlyOnceWith(s.input);
});
it("reports uncertain action before reference and still records both scores", async () => {
  const s = setup();
  for (const name of ["action", "reference"])
    s.receipt.decision!.answers.find((a) => a.name === name)!.confidence = 0.5;
  const diagnostic = vi.fn();
  await new NativeDecisionsGateway(s.fallback, s.receipt, diagnostic).request(
    s.input,
  );
  expect(diagnostic).toHaveBeenCalledWith("native_action_uncertain");
  expect(diagnostic.mock.calls[0][0]).toBe("native_answer_scores");
  expect(s.fallback.request).toHaveBeenCalledExactlyOnceWith(s.input);
});

function setSupport(s: ReturnType<typeof setup>, name: string, value: number) {
  const a = s.receipt.decision!.answers.find((a) => a.name === name)!;
  a.confidence = value;
  const others = a.probabilities!.length - 1;
  a.probabilities = a.probabilities!.map((p) => ({
    value: p.value,
    probability: p.value === a.choice ? value : (1 - value) / others,
  }));
}
it("admits the observed 0.94 singular reference with strong corroboration", async () => {
  const s = setup();
  setSupport(s, "action", 0.96);
  setSupport(s, "color", 0.99);
  setSupport(s, "reference", 0.94);
  const diagnostic = vi.fn();
  const r = await new NativeDecisionsGateway(
    s.fallback,
    s.receipt,
    diagnostic,
  ).request(s.input);
  expect(r.status === "completed" && r.toolCalls[0].toolName).toBe(
    "stage_canvas_changes",
  );
  expect(diagnostic).toHaveBeenCalledWith("native_low_risk_reference_admitted");
  expect(s.fallback.request).not.toHaveBeenCalled();
});
it.each([
  "lowReference",
  "weakSupport",
  "lowAction",
  "lowColor",
  "incomplete",
  "noUndo",
  "group",
  "previous",
  "named",
  "selectionAction",
  "fillOnly",
  "staleSelection",
])("retains strict safeguards for %s", async (kind) => {
  const s = setup();
  setSupport(s, "reference", 0.94);
  if (kind === "lowReference") setSupport(s, "reference", 0.899);
  if (kind === "weakSupport") {
    setSupport(s, "reference", 0.9);
    setSupport(s, "action", 0.95);
    setSupport(s, "color", 0.95);
  }
  if (kind === "lowAction") setSupport(s, "action", 0.94);
  if (kind === "lowColor") setSupport(s, "color", 0.94);
  if (kind === "incomplete")
    s.receipt.decision!.answers.find(
      (a) => a.name === "complete",
    )!.probability = 0.98;
  if (kind === "noUndo")
    s.input.allowedToolNames = s.input.allowedToolNames.filter(
      (n) => n !== "undo_last_ai_change",
    );
  if (kind === "group") {
    s.receipt.snapshot.selectedIds.push(ids.run);
    s.input.invocation.selectedPathIds.push(ids.run);
  }
  if (kind === "previous") {
    s.receipt.snapshot.selectedIds = [];
    s.input.invocation.selectedPathIds = [];
    s.receipt.snapshot.previousTargetIds = [ids.object];
  }
  if (kind === "named" || kind === "selectionAction") {
    const a = s.receipt.decision!.answers.find(
      (a) => a.name === (kind === "named" ? "reference" : "action"),
    )!;
    a.choice = kind === "named" ? "candidate" : "select";
    setSupport(s, a.name, kind === "named" ? 0.94 : 1);
  }
  if (kind === "fillOnly")
    s.receipt.decision!.answers.find(
      (a) => a.name === "fillOnly",
    )!.probability = 1;
  if (kind === "staleSelection") s.input.invocation.selectedPathIds = [ids.run];
  await s.gateway.request(s.input);
  expect(s.fallback.request).toHaveBeenCalledExactlyOnceWith(s.input);
});

it.each([0.9, 0.92, 0.949])(
  "accepts reference support %s only with strong low-risk corroboration",
  async (support) => {
    const s = setup();
    setSupport(s, "reference", support);
    const r = await s.gateway.request(s.input);
    expect(r.status === "completed" && r.toolCalls[0].toolName).toBe(
      "stage_canvas_changes",
    );
    expect(s.fallback.request).not.toHaveBeenCalled();
  },
);
it("retains stale-context rejection even inside the low-risk score band", async () => {
  const s = setup();
  setSupport(s, "reference", 0.94);
  s.receipt.stale = true;
  const r = await s.gateway.request(s.input);
  expect(r.status === "completed" && r.toolCalls[0].toolName).toBe(
    "ask_voice_clarification",
  );
  expect(s.fallback.request).not.toHaveBeenCalled();
});

function literalGateway(
  s: ReturnType<typeof setup>,
  text = "Make it blue",
  diagnostic = vi.fn(),
) {
  return new NativeDecisionsGateway(
    s.fallback,
    s.receipt,
    diagnostic,
    undefined,
    JSON.stringify({
      previouslyHandledThroughMs: 0,
      fragments: [{ speaker: "user", text, startMs: 100, endMs: 900 }],
    }),
  );
}
it("binds literal it to verified selection despite variable reference confidence", async () => {
  const s = setup();
  setSupport(s, "reference", 0.8);
  const diagnostic = vi.fn();
  const r = await literalGateway(s, "Make it blue", diagnostic).request(
    s.input,
  );
  expect(r.status === "completed" && r.toolCalls[0].toolName).toBe(
    "stage_canvas_changes",
  );
  expect(diagnostic).toHaveBeenCalledWith("native_literal_reference_admitted");
  expect(s.fallback.request).not.toHaveBeenCalled();
});
it.each([
  "lowAction",
  "colorDisagreement",
  "colorMismatch",
  "pluralWithoutSelection",
  "singularGroup",
  "changedSelection",
  "negative",
  "named",
  "compound",
  "newerSpeech",
])("literal syntax never bypasses %s", async (kind) => {
  const s = setup();
  setSupport(s, "reference", 0.8);
  let text = "Make it blue";
  if (kind === "lowAction") setSupport(s, "action", 0.84);
  if (kind === "colorDisagreement") {
    s.receipt.decision!.answers.find((a) => a.name === "color")!.choice =
      "none";
    setSupport(s, "color", 0.84);
  }
  if (kind === "colorMismatch") text = "Make it red";
  if (kind === "pluralWithoutSelection") {
    text = "Make them blue";
    s.receipt.snapshot.selectedIds = [];
    s.input.invocation.selectedPathIds = [];
  }
  if (kind === "singularGroup") {
    s.receipt.snapshot.selectedIds.push(ids.run);
    s.input.invocation.selectedPathIds.push(ids.run);
  }
  if (kind === "changedSelection")
    s.input.invocation.selectedPathIds = [ids.run];
  if (kind === "negative") text = "Do not make it blue";
  if (kind === "named") text = "Make Pine blue";
  if (kind === "compound") text = "Make it blue and delete it";
  if (kind === "newerSpeech") s.receipt.requestOffsetMs = 800;
  await literalGateway(s, text).request(s.input);
  expect(s.fallback.request).toHaveBeenCalledExactlyOnceWith(s.input);
});
it("literal them applies to every verified selected shape in one transaction", async () => {
  const s = setup();
  setSupport(s, "reference", 0.4);
  s.receipt.snapshot.selectedIds.push(ids.run);
  s.input.invocation.selectedPathIds.push(ids.run);
  s.input.projection.objects.push({
    ...s.input.projection.objects[0],
    id: ids.run,
  });
  const r = await literalGateway(s, "Make them blue").request(s.input);
  expect(
    r.status === "completed" && r.toolCalls[0].arguments.commands,
  ).toHaveLength(2);
  expect(s.fallback.request).not.toHaveBeenCalled();
});

function priorSetup(group = false) {
  const s = setup();
  setSupport(s, "reference", 0.8);
  s.receipt.snapshot.selectedIds = [];
  s.input.invocation.selectedPathIds = [];
  s.receipt.snapshot.previousTargetIds = [ids.object];
  if (group) {
    s.receipt.snapshot.previousTargetIds.push(ids.run);
    s.input.projection.objects.push({
      ...s.input.projection.objects[0],
      id: ids.run,
    });
  }
  return s;
}
function priorGateway(
  s: ReturnType<typeof setup>,
  text: string,
  targets = s.receipt.snapshot.previousTargetIds,
  diagnostic = vi.fn(),
) {
  return new NativeDecisionsGateway(
    s.fallback,
    s.receipt,
    diagnostic,
    undefined,
    JSON.stringify({
      conversationalTargetIds: targets,
      previouslyHandledThroughMs: 0,
      fragments: [{ speaker: "user", text, startMs: 100, endMs: 900 }],
    }),
  );
}
it.each([false, true])(
  "literal remembered target group=%s bypasses only reference confidence",
  async (group) => {
    const s = priorSetup(group);
    const diagnostic = vi.fn();
    const r = await priorGateway(
      s,
      group ? "Make them blue" : "Make it blue",
      undefined,
      diagnostic,
    ).request(s.input);
    expect(
      r.status === "completed" && r.toolCalls[0].arguments.commands,
    ).toHaveLength(group ? 2 : 1);
    expect(
      r.status === "completed" && r.reply.contextualTargetObjectIds,
    ).toEqual(s.receipt.snapshot.previousTargetIds);
    expect(diagnostic).toHaveBeenCalledWith(
      "native_literal_previous_reference_admitted",
    );
    expect(s.fallback.request).not.toHaveBeenCalled();
  },
);
it.each([
  "historyMismatch",
  "newSession",
  "deletedMember",
  "singularGroup",
  "pluralSingle",
  "lowAction",
  "colorDisagreement",
])("does not reuse a remembered target with %s", async (kind) => {
  const group = kind !== "pluralSingle";
  const s = priorSetup(group);
  let targets = s.receipt.snapshot.previousTargetIds;
  let text = "Make them blue";
  if (kind === "historyMismatch") targets = [ids.object];
  if (kind === "newSession") {
    s.receipt.snapshot.previousTargetIds = [];
    targets = [];
  }
  if (kind === "deletedMember")
    s.input.projection.objects = s.input.projection.objects.filter(
      (o) => o.id !== ids.run,
    );
  if (kind === "singularGroup") text = "Make it blue";
  if (kind === "lowAction") setSupport(s, "action", 0.84);
  if (kind === "colorDisagreement") {
    s.receipt.decision!.answers.find((a) => a.name === "color")!.choice =
      "none";
    setSupport(s, "color", 0.84);
  }
  await priorGateway(s, text, targets).request(s.input);
  expect(s.fallback.request).toHaveBeenCalledExactlyOnceWith(s.input);
});
it("a new manual selection takes precedence over the remembered group", async () => {
  const s = priorSetup(true);
  s.receipt.snapshot.selectedIds = [ids.object];
  s.input.invocation.selectedPathIds = [ids.object];
  const r = await priorGateway(s, "Make it blue").request(s.input);
  expect(r.status === "completed" && r.reply.contextualTargetObjectIds).toEqual(
    [ids.object],
  );
  expect(
    r.status === "completed" && r.toolCalls[0].arguments.commands,
  ).toHaveLength(1);
  expect(s.fallback.request).not.toHaveBeenCalled();
});
it("a strong semantic plural reference can use the entire verified prior group", async () => {
  const s = priorSetup(true);
  const a = s.receipt.decision!.answers.find((a) => a.name === "reference")!;
  a.choice = "plural";
  setSupport(s, "reference", 1);
  const r = await priorGateway(
    s,
    "Change those objects to the blue palette",
  ).request(s.input);
  expect(
    r.status === "completed" && r.toolCalls[0].arguments.commands,
  ).toHaveLength(2);
  expect(s.fallback.request).not.toHaveBeenCalled();
});
it("a changed semantic prior group asks clarification without partial mutation", async () => {
  const s = priorSetup(true);
  const a = s.receipt.decision!.answers.find((a) => a.name === "reference")!;
  a.choice = "plural";
  setSupport(s, "reference", 1);
  const r = await priorGateway(s, "Change those objects to the blue palette", [
    ids.object,
  ]).request(s.input);
  expect(r.status === "completed" && r.toolCalls[0].toolName).toBe(
    "ask_voice_clarification",
  );
  expect(s.fallback.request).not.toHaveBeenCalled();
});

it.each(["action", "color"])(
  "literal palette evidence admits moderate %s with strong corroboration",
  async (judgment) => {
    const s = priorSetup(true);
    setSupport(s, "reference", 0.6);
    setSupport(s, judgment, judgment === "color" ? 0.87 : 0.89);
    const diagnostic = vi.fn();
    const r = await priorGateway(
      s,
      "Make them blue",
      undefined,
      diagnostic,
    ).request(s.input);
    expect(r.status === "completed" && r.toolCalls[0].toolName).toBe(
      "stage_canvas_changes",
    );
    expect(
      r.status === "completed" && r.toolCalls[0].arguments.commands,
    ).toHaveLength(2);
    expect(diagnostic).toHaveBeenCalledWith("native_low_risk_palette_admitted");
    expect(s.fallback.request).not.toHaveBeenCalled();
  },
);
it.each([0.84, 0.9])(
  "literal palette action/color support %s is judged jointly",
  async (support) => {
    const s = setup();
    setSupport(s, "action", support);
    setSupport(s, "color", support);
    await literalGateway(s).request(s.input);
    if (support === 0.84)
      expect(s.fallback.request).toHaveBeenCalledExactlyOnceWith(s.input);
    else expect(s.fallback.request).not.toHaveBeenCalled();
  },
);
it.each([
  "notLiteral",
  "conflictingColor",
  "wrongAction",
  "missingUndo",
  "weakComplete",
  "surfaceRestriction",
  "stale",
  "missingMember",
])("soft palette admission retains %s rejection", async (kind) => {
  const s = priorSetup(true);
  setSupport(s, "color", 0.87);
  let text = "Make them blue";
  if (kind === "notLiteral") text = "Please change the objects to a blue shade";
  if (kind === "conflictingColor") text = "Make them red";
  if (kind === "wrongAction") {
    const a = s.receipt.decision!.answers.find((a) => a.name === "action")!;
    a.choice = "select";
    setSupport(s, "action", 1);
  }
  if (kind === "missingUndo")
    s.input.allowedToolNames = s.input.allowedToolNames.filter(
      (n) => n !== "undo_last_ai_change",
    );
  if (kind === "weakComplete")
    s.receipt.decision!.answers.find(
      (a) => a.name === "complete",
    )!.probability = 0.94;
  if (kind === "surfaceRestriction")
    s.receipt.decision!.answers.find(
      (a) => a.name === "outlineOnly",
    )!.probability = 1;
  if (kind === "stale") s.receipt.stale = true;
  if (kind === "missingMember")
    s.input.projection.objects = s.input.projection.objects.filter(
      (o) => o.id !== ids.run,
    );
  const r = await priorGateway(s, text).request(s.input);
  if (kind === "stale")
    expect(r.status === "completed" && r.toolCalls[0].toolName).toBe(
      "ask_voice_clarification",
    );
  else expect(s.fallback.request).toHaveBeenCalledExactlyOnceWith(s.input);
});

it.each([false, true])(
  "uses the exact agreed palette enum despite 0.80 model color confidence; prior group=%s",
  async (prior) => {
    const s = prior ? priorSetup(true) : setup();
    setSupport(s, "color", 0.8);
    setSupport(s, "reference", 0.7);
    const diagnostic = vi.fn();
    const gateway = prior
      ? priorGateway(s, "Make them blue", undefined, diagnostic)
      : literalGateway(s, "Make it blue", diagnostic);
    const r = await gateway.request(s.input);
    expect(r.status === "completed" && r.toolCalls[0].toolName).toBe(
      "stage_canvas_changes",
    );
    if (r.status === "completed") {
      const commands = r.toolCalls[0].arguments.commands as Array<{
        payload: { style: { fill: string } };
      }>;
      expect(
        commands.every(
          (c) =>
            c.payload.style.fill ===
            canvasColorPairs.find((c) => c.name === "Blue")!.fill,
        ),
      ).toBe(true);
    }
    expect(diagnostic).toHaveBeenCalledWith("native_low_risk_palette_admitted");
    expect(s.fallback.request).not.toHaveBeenCalled();
  },
);
it("does not silently use the model's strongly supported different color", async () => {
  const s = setup();
  s.receipt.decision!.answers.find((a) => a.name === "color")!.choice = "Red";
  setSupport(s, "color", 1);
  const diagnostic = vi.fn();
  await literalGateway(s, "Make it blue", diagnostic).request(s.input);
  expect(diagnostic).toHaveBeenCalledWith("native_literal_color_conflict");
  expect(s.fallback.request).toHaveBeenCalledExactlyOnceWith(s.input);
});

it("uses canonical fresh grounding during context recovery without native answers", async () => {
  const s = setup();
  Object.assign(s.receipt, {
    stale: true,
    outcome: "unavailable",
    contextRecovery: true,
  });
  delete s.receipt.decision;
  await s.gateway.request(s.input);
  expect(s.fallback.request).toHaveBeenCalledOnce();
  expect(s.fallback.request).toHaveBeenCalledWith(s.input);
});
it("does not use a recovery hint to execute stale completed native answers", async () => {
  const s = setup();
  Object.assign(s.receipt, { stale: true, contextRecovery: true });
  const result = await s.gateway.request(s.input);
  expect(s.fallback.request).not.toHaveBeenCalled();
  expect(result.status === "completed" && result.toolCalls[0].toolName).toBe(
    "ask_voice_clarification",
  );
});
