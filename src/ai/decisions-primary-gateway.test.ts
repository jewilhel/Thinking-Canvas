import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { DecisionsAdapter } from "./decisions-adapter";
import { DecisionsPrimaryGateway } from "./decisions-primary-gateway";
import { parseDecisionsEnvironment } from "./decisions-config";
import { invocation, projection, ids } from "./jev-test-fixture";
import type { PrimaryAiGateway } from "./primary-ai-gateway";
const flags = parseDecisionsEnvironment({
  THINKING_CANVAS_DECISIONS_ENABLED: "true",
  THINKING_CANVAS_DECISIONS_DATA_APPROVED: "true",
  THINKING_CANVAS_DECISIONS_NAVIGATION: "true",
  THINKING_CANVAS_DECISIONS_STYLING: "true",
});
function setup(
  choices: Record<string, string>,
  complete = 1,
  ambiguousProbability = choices.ambiguousTarget === "yes" ? 1 : 0,
) {
  const fallback = {
    request: vi.fn().mockResolvedValue({
      status: "failed",
      requestId: "fallback",
      errorCode: "fixture",
    }),
  } satisfies PrimaryAiGateway;
  const transport = vi.fn(
    async (
      request: Parameters<ConstructorParameters<typeof DecisionsAdapter>[1]>[0],
    ) => ({
      model: "gpt-6-luna",
      usage: { input_tokens: 100, output_tokens: 50 },
      answers: Object.fromEntries(
        Object.entries(request.questions).map(([id, question]) => [
          id,
          question.type === "noul"
            ? {
                type: "noul",
                noul:
                  id === "ambiguousTarget"
                    ? ambiguousProbability
                    : id === "spokenConfirmation"
                      ? choices.spokenConfirmation === "yes"
                        ? 1
                        : 0
                      : complete,
              }
            : question.type === "choice"
              ? {
                  type: "choice",
                  choice:
                    choices[id] ?? (id === "reference" ? "candidate" : "none"),
                  confidence: 1,
                  probabilities: Object.fromEntries(
                    Object.keys(question.criteria).map((key) => [
                      key,
                      key ===
                      (choices[id] ??
                        (id === "reference" ? "candidate" : "none"))
                        ? 1
                        : 0,
                    ]),
                  ),
                }
              : null,
        ]),
      ),
    }),
  );
  const meter = {
    reserve: vi.fn().mockResolvedValue("id"),
    settle: vi.fn().mockResolvedValue(undefined),
  };
  const adapter = new DecisionsAdapter(meter, transport);
  const input = {
    invocation: {
      ...invocation,
      authority: "trusted_editor" as const,
      instruction: "Select Alpha",
    },
    projection,
    allowedToolNames: ["navigate_canvas", "stage_canvas_changes"] as Parameters<
      PrimaryAiGateway["request"]
    >[0]["allowedToolNames"],
  };
  return { adapter, fallback, transport, input };
}
describe("bounded gateway preserves canonical execution and full fallback", () => {
  it.each([
    {
      reference: "selection",
      selected: [ids.object],
      prior: [],
      expected: true,
    },
    {
      reference: "selection",
      selected: [ids.object],
      prior: [],
      expected: true,
    },
    { reference: "selection", selected: [], prior: [], expected: false },
    {
      reference: "previous_object",
      selected: [],
      prior: [ids.object],
      expected: true,
    },
    {
      reference: "previous_object",
      selected: [ids.object],
      prior: [ids.object],
      expected: false,
    },
    {
      reference: "previous_object",
      selected: [],
      prior: ["00000000-0000-4000-8000-000000000099"],
      expected: false,
    },
    { reference: "none", selected: [ids.object], prior: [], expected: false },
  ])(
    "binds verified reference source with strict counts: $reference / $selected / $prior",
    async ({ reference, selected, prior, expected }) => {
      const { adapter, fallback, input } = setup({
        action: "palette",
        reference,
        target: "none",
        color: "Blue",
      });
      input.invocation.selectedPathIds = selected;
      input.invocation.instruction = "Make it blue";
      const result = await new DecisionsPrimaryGateway(
        fallback,
        adapter,
        flags,
        undefined,
        JSON.stringify({
          conversationalTargetIds: prior,
          fragments: [
            {
              speaker: "user",
              text: "Make it blue",
              startMs: 1000,
              endMs: 2000,
            },
          ],
        }),
      ).request(input);
      expect(result.status === "completed").toBe(expected);
      if (result.status === "completed")
        expect(result.toolCalls[0].arguments.commands).toEqual([
          {
            type: "object.style",
            payload: {
              objectId: ids.object,
              style: { fill: "#38bdf8", outline: "#0369a1" },
            },
          },
        ]);
    },
  );
  it("does not use an uncertain reference source or trust stale selected IDs", async () => {
    for (const stale of [false, true]) {
      const { adapter, fallback, input, transport } = setup({
        action: "palette",
        reference: "selection",
        target: "none",
        color: "Blue",
      });
      input.invocation.selectedPathIds = [
        stale ? "00000000-0000-4000-8000-000000000099" : ids.object,
      ];
      if (!stale) {
        const original = transport.getMockImplementation()!;
        transport.mockImplementation(async (request) => {
          const response = await original(request);
          const answer = response.answers.reference;
          if (answer?.type === "choice") answer.confidence = 0.94;
          return response;
        });
      }
      await new DecisionsPrimaryGateway(fallback, adapter, flags).request(
        input,
      );
      expect(fallback.request).toHaveBeenCalledWith(input);
    }
  });
  it("uses a verified conversational referent without turning it into a forced target", async () => {
    const { adapter, fallback, input, transport } = setup({
      action: "palette",
      target: "t0",
      color: "Blue",
    });
    const context = JSON.stringify({
      conversationalTargetIds: [ids.object],
      fragments: [
        { speaker: "user", text: "Make it blue.", startMs: 6000, endMs: 6500 },
      ],
      previouslyHandledThroughMs: 5000,
    });
    const result = await new DecisionsPrimaryGateway(
      fallback,
      adapter,
      flags,
      undefined,
      context,
    ).request(input);
    expect(result.status).toBe("completed");
    if (result.status !== "completed") throw new Error("Expected color change");
    expect(result.toolCalls[0].arguments.commands).toEqual([
      {
        type: "object.style",
        payload: {
          objectId: ids.object,
          style: { fill: "#38bdf8", outline: "#0369a1" },
        },
      },
    ]);
    expect(transport.mock.calls[0][0].state).toMatchObject({
      pronounTarget: ["t0"],
    });
    const stale = setup({
      action: "palette",
      target: "conversational_target",
      color: "Blue",
    });
    await new DecisionsPrimaryGateway(
      stale.fallback,
      stale.adapter,
      flags,
      undefined,
      context.replace(ids.object, "00000000-0000-4000-8000-000000000099"),
    ).request(stale.input);
    expect(stale.fallback.request).toHaveBeenCalledWith(stale.input);
  });
  it("supplies a current selection independently of the previous conversational target", async () => {
    const { adapter, fallback, input, transport } = setup({
      action: "palette",
      target: "t1",
      color: "Blue",
    });
    const beta = "00000000-0000-4000-8000-000000000009";
    input.projection = structuredClone(input.projection);
    input.projection.objects.push({
      ...structuredClone(input.projection.objects[0]),
      id: beta,
      summary: "Beta",
    });
    input.invocation.selectedPathIds = [beta];
    const result = await new DecisionsPrimaryGateway(
      fallback,
      adapter,
      flags,
      undefined,
      JSON.stringify({
        conversationalTargetIds: [ids.object],
        previouslyHandledThroughMs: 0,
        fragments: [
          { speaker: "user", text: "Make it blue", startMs: 1000, endMs: 2000 },
        ],
      }),
    ).request(input);
    expect(transport.mock.calls[0][0].state).toMatchObject({
      orderedSelection: ["t1"],
      pronounTarget: ["t1"],
    });
    expect(result.status).toBe("completed");
    if (result.status !== "completed")
      throw new Error("Expected selected target action");
    expect(result.toolCalls[0].arguments.commands).toEqual([
      {
        type: "object.style",
        payload: {
          objectId: beta,
          style: { fill: "#38bdf8", outline: "#0369a1" },
        },
      },
    ]);
  });
  it("applies a shared palette change to every selected shape in one transaction", async () => {
    const { adapter, fallback, input } = setup({
      action: "palette",
      reference: "selection",
      target: "none",
      color: "Blue",
    });
    const beta = "00000000-0000-4000-8000-000000000009";
    input.projection = structuredClone(input.projection);
    input.projection.objects.push({
      ...structuredClone(input.projection.objects[0]),
      id: beta,
      summary: "Beta",
    });
    input.invocation.selectedPathIds = [ids.object, beta];
    input.invocation.instruction = "Make them blue";
    const result = await new DecisionsPrimaryGateway(
      fallback,
      adapter,
      flags,
    ).request(input);
    expect(result.status).toBe("completed");
    if (result.status !== "completed")
      throw new Error("Expected selected group action");
    expect(result.toolCalls).toHaveLength(1);
    expect(result.toolCalls[0].arguments.commands).toEqual(
      [ids.object, beta].map((objectId) => ({
        type: "object.style",
        payload: { objectId, style: { fill: "#38bdf8", outline: "#0369a1" } },
      })),
    );
  });
  it("limits the performance eligibility experiment to preview simple actions", async () => {
    for (const environment of ["preview", "production"]) {
      vi.stubEnv("APP_ENV", environment);
      try {
        const { adapter, fallback, input } = setup(
          { action: "select", target: "t0" },
          0.93,
        );
        await new DecisionsPrimaryGateway(fallback, adapter, {
          ...flags,
          THINKING_CANVAS_DECISIONS_PERFORMANCE_TRIAL: true,
        }).request(input);
        expect(fallback.request.mock.calls.length).toBe(
          environment === "preview" ? 0 : 1,
        );
        const low = setup({ action: "select", target: "t0" }, 0.89);
        await new DecisionsPrimaryGateway(low.fallback, low.adapter, {
          ...flags,
          THINKING_CANVAS_DECISIONS_PERFORMANCE_TRIAL: true,
        }).request(low.input);
        expect(low.fallback.request).toHaveBeenCalledWith(low.input);
        const document = setup({ action: "open_document", target: "t0" }, 0.93);
        await new DecisionsPrimaryGateway(document.fallback, document.adapter, {
          ...flags,
          THINKING_CANVAS_DECISIONS_PERFORMANCE_TRIAL: true,
        }).request(document.input);
        expect(document.fallback.request).toHaveBeenCalledWith(document.input);
      } finally {
        vi.unstubAllEnvs();
      }
    }
  });
  it("preserves original-wording fallback when ambiguity is uncertain or its capability is disabled", async () => {
    for (const enabled of [true, false]) {
      const { adapter, fallback, input, transport } = setup(
        { ambiguousTarget: "yes" },
        0,
        enabled ? 0.94 : 1,
      );
      const duplicate = structuredClone(input.projection.objects[0]);
      duplicate.id = ids.canvas;
      duplicate.state.id = ids.canvas;
      input.projection = {
        ...input.projection,
        objects: [input.projection.objects[0], duplicate],
      };
      input.allowedToolNames.push("ask_voice_clarification");
      await new DecisionsPrimaryGateway(fallback, adapter, {
        ...flags,
        THINKING_CANVAS_DECISIONS_CLARIFICATION: enabled,
      }).request(input);
      expect(fallback.request).toHaveBeenCalledWith(input);
      expect(
        Object.hasOwn(transport.mock.calls[0][0].questions, "ambiguousTarget"),
      ).toBe(enabled);
    }
  });
  it("keeps a confident duplicate-target clarification out of the mutation fallback", async () => {
    const { adapter, fallback, input } = setup({ ambiguousTarget: "yes" }, 0);
    const first = input.projection.objects[0];
    const duplicate = structuredClone(first);
    duplicate.id = ids.canvas;
    duplicate.state.id = ids.canvas;
    input.projection = { ...input.projection, objects: [first, duplicate] };
    input.allowedToolNames.push("ask_voice_clarification");
    const result = await new DecisionsPrimaryGateway(fallback, adapter, {
      ...flags,
      THINKING_CANVAS_DECISIONS_CLARIFICATION: true,
    }).request(input);
    expect(fallback.request).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      toolCalls: [{ toolName: "ask_voice_clarification" }],
    });
  });
  it("retains every candidate and resolves a compact reference to its original identity", async () => {
    const { adapter, fallback, input, transport } = setup({
      action: "select",
      target: "t199",
    });
    const objects = Array.from({ length: 200 }, (_, index) => {
      const object = structuredClone(projection.objects[0]);
      const id = `10000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`;
      return {
        ...object,
        id,
        summary: `Card ${index}`,
        state: { ...object.state, id },
      };
    });
    const result = await new DecisionsPrimaryGateway(
      fallback,
      adapter,
      flags,
    ).request({
      ...input,
      projection: { ...projection, objects },
    });
    expect(fallback.request).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      toolCalls: [{ arguments: { objectIds: [objects[199].id] } }],
    });
    const request = transport.mock.calls[0][0];
    expect(
      (request.state as { candidates: unknown[] }).candidates,
    ).toHaveLength(200);
  });
  it("passes fresh participant indexes to Decisions without dropping clarification or completed context", async () => {
    const { adapter, fallback, input, transport } = setup({
      action: "select",
      target: "t0",
    });
    const context = {
      previouslyHandledThroughMs: 100,
      fragments: [
        { speaker: "user", text: "Make it blue", endMs: 100 },
        { speaker: "assistant", text: "Already blue", endMs: 110 },
        { speaker: "user", text: "Select Alpha instead", endMs: 120 },
      ],
      completedTasks: [{ text: "Made it blue" }],
      pendingClarification: { question: "Left or right?" },
      freshParticipantFragmentIndexes: [0],
    };
    await new DecisionsPrimaryGateway(
      fallback,
      adapter,
      flags,
      undefined,
      JSON.stringify(context),
    ).request(input);
    expect(transport.mock.calls[0][0].state).toMatchObject({
      currentRequest: {
        participantTurns: ["Select Alpha instead"],
        pendingClarification: context.pendingClarification,
        observedRequestContext: null,
      },
      originalRequest: {
        fragments: context.fragments,
        completedTasks: context.completedTasks,
        pendingClarification: context.pendingClarification,
        freshParticipantFragmentIndexes: [2],
      },
    });
    expect(fallback.request).not.toHaveBeenCalled();
  });
  it("emits existing navigation arguments", async () => {
    const { adapter, fallback, input } = setup({
      action: "select",
      target: "t0",
    });
    const result = await new DecisionsPrimaryGateway(
      fallback,
      adapter,
      flags,
    ).request(input);
    expect(result).toMatchObject({
      status: "completed",
      toolCalls: [
        {
          toolName: "navigate_canvas",
          arguments: { action: "select", objectIds: [ids.object] },
        },
      ],
    });
    expect(fallback.request).not.toHaveBeenCalled();
  });
  it("uses palette constants for supported style arguments", async () => {
    const { adapter, fallback, input } = setup({
      action: "fill",
      target: "t0",
      color: "Blue",
    });
    const result = await new DecisionsPrimaryGateway(
      fallback,
      adapter,
      flags,
    ).request(input);
    expect(result).toMatchObject({
      toolCalls: [
        {
          toolName: "stage_canvas_changes",
          arguments: {
            commands: [
              {
                type: "object.style",
                payload: { objectId: ids.object, style: { fill: "#38bdf8" } },
              },
            ],
          },
        },
      ],
    });
  });
  it.each([
    ["palette", "Blue", { fill: "#38bdf8", outline: "#0369a1" }],
    ["palette", "Light blue", { fill: "#dbeafe", outline: "#2563eb" }],
    ["fill", "Blue", { fill: "#38bdf8" }],
    ["outline", "Blue", { outline: "#0369a1" }],
  ])(
    "applies %s %s with exactly the requested style scope",
    async (action, color, style) => {
      const { adapter, fallback, input } = setup({
        action: action as string,
        target: "t0",
        color: color as string,
      });
      const result = await new DecisionsPrimaryGateway(
        fallback,
        adapter,
        flags,
      ).request(input);
      expect(result.status).toBe("completed");
      if (result.status !== "completed")
        throw new Error("Expected style command");
      expect(result.toolCalls).toHaveLength(1);
      expect(result.toolCalls[0].arguments.commands).toEqual([
        { type: "object.style", payload: { objectId: ids.object, style } },
      ]);
      expect(fallback.request).not.toHaveBeenCalled();
    },
  );
  it("falls back unchanged for compound or unsupported requests", async () => {
    const { adapter, fallback, input } = setup(
      { action: "select", target: "t0" },
      0,
    );
    await new DecisionsPrimaryGateway(fallback, adapter, flags).request(input);
    expect(fallback.request).toHaveBeenCalledWith(input);
  });
  it("cannot emit tools outside current authority", async () => {
    const { adapter, fallback, input } = setup({
      action: "fill",
      target: "t0",
      color: "Blue",
    });
    input.allowedToolNames = ["navigate_canvas"];
    await new DecisionsPrimaryGateway(fallback, adapter, flags).request(input);
    expect(fallback.request).toHaveBeenCalledWith(input);
  });
  it("retains off-screen candidates and declines oversized candidate sets", async () => {
    const { adapter, fallback, transport, input } = setup({
      action: "select",
      target: "t0",
    });
    input.projection = {
      ...projection,
      objects: Array.from({ length: 253 }, () => projection.objects[0]!),
    };
    await new DecisionsPrimaryGateway(fallback, adapter, flags).request(input);
    expect(transport).not.toHaveBeenCalled();
    expect(fallback.request).toHaveBeenCalledWith(input);
  });
  it("shadow never emits its chosen action", async () => {
    const { adapter, fallback, input } = setup({
      action: "select",
      target: "t0",
    });
    const gateway = new DecisionsPrimaryGateway(fallback, adapter, {
      ...flags,
      THINKING_CANVAS_DECISIONS_SHADOW: true,
    });
    expect(await gateway.request(input)).toMatchObject({
      requestId: "fallback",
    });
    await gateway.drainShadow();
    expect(fallback.request).toHaveBeenCalledOnce();
  });
});

it("records bounded routing reasons and attributes direct Decisions usage", async () => {
  const { adapter, fallback, input } = setup({
    action: "select",
    target: "t0",
  });
  const diagnostic = vi.fn();
  const gateway = new DecisionsPrimaryGateway(
    fallback,
    adapter,
    flags,
    undefined,
    undefined,
    diagnostic,
  );
  const result = await gateway.request(input);
  expect(result).toMatchObject({
    status: "completed",
    spokenConfirmationRequired: false,
    telemetry: { model: "gpt-6-luna", inputTokens: 100, outputTokens: 50 },
  });
  expect(diagnostic).toHaveBeenCalledWith(
    expect.objectContaining({ reason: "direct_action", mode: "active" }),
  );
  expect(JSON.stringify(diagnostic.mock.calls)).not.toContain("Alpha");
  await gateway.request({
    ...input,
    projection: { ...input.projection, truncated: true },
  });
  expect(diagnostic).toHaveBeenLastCalledWith(
    expect.objectContaining({ reason: "projection_bound" }),
  );
  expect(fallback.request).toHaveBeenCalledOnce();
});

it("distinguishes failed admission from an uncertain semantic decision", async () => {
  const { adapter, fallback, input } = setup({ action: "none" }, 0);
  const diagnostic = vi.fn();
  await new DecisionsPrimaryGateway(
    fallback,
    adapter,
    flags,
    undefined,
    undefined,
    diagnostic,
  ).request(input);
  expect(diagnostic).toHaveBeenCalledWith(
    expect.objectContaining({ reason: "request_not_atomic_or_supported" }),
  );
  const rejected = new DecisionsAdapter(
    {
      reserve: async () => {
        throw new Error("private budget detail");
      },
      settle: async () => {},
    },
    async () => {
      throw new Error("must not dispatch");
    },
  );
  await new DecisionsPrimaryGateway(
    fallback,
    rejected,
    flags,
    undefined,
    undefined,
    diagnostic,
  ).request(input);
  expect(diagnostic).toHaveBeenLastCalledWith(
    expect.objectContaining({ reason: "admission_rejected" }),
  );
  expect(JSON.stringify(diagnostic.mock.calls)).not.toContain(
    "private budget detail",
  );
});

it("retains explicitly requested spoken confirmation for a direct Decisions action", async () => {
  const { adapter, fallback, input } = setup({
    action: "select",
    target: "t0",
    spokenConfirmation: "yes",
  });
  const result = await new DecisionsPrimaryGateway(
    fallback,
    adapter,
    flags,
  ).request(input);
  expect(result).toMatchObject({
    status: "completed",
    spokenConfirmationRequired: true,
  });
  expect(fallback.request).not.toHaveBeenCalled();
});
