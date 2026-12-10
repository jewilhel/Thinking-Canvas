import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { DecisionsAdapter } from "./decisions-adapter";
import {
  decisionsUsageUnits,
  parseDecisionsEnvironment,
} from "./decisions-config";

const input = {
  state: "Synthetic request",
  questions: {
    route: {
      type: "choice" as const,
      instructions: "Choose",
      criteria: { action: "Action", none: "No match" },
    },
  },
  dataClass: "synthetic" as const,
  participantDataApproved: false,
};
function setup(raw: unknown) {
  const meter = {
    reserve: vi.fn().mockResolvedValue("reservation"),
    settle: vi.fn().mockResolvedValue(undefined),
  };
  const transport = vi.fn().mockResolvedValue(raw);
  return { adapter: new DecisionsAdapter(meter, transport), meter, transport };
}
const valid = {
  model: "gpt-6-luna",
  answers: {
    route: {
      type: "choice",
      choice: "action",
      confidence: 1,
      probabilities: { action: 1, none: 0 },
    },
  },
  usage: { input_tokens: 100, output_tokens: 20 },
};
describe("metered Decisions boundary", () => {
  it("settles usage and returns typed decisions", async () => {
    const { adapter, meter } = setup(valid);
    expect((await adapter.decide(input)).answers.route).toMatchObject({
      choice: "action",
    });
    expect(meter.settle).toHaveBeenCalledWith(
      "reservation",
      decisionsUsageUnits(100),
    );
  });
  it("blocks participant content before reservation or dispatch", async () => {
    const { adapter, meter, transport } = setup(valid);
    await expect(
      adapter.decide({ ...input, dataClass: "participant" }),
    ).rejects.toThrow("approval");
    expect(meter.reserve).not.toHaveBeenCalled();
    expect(transport).not.toHaveBeenCalled();
  });
  it("rejects invented targets while charging returned usage", async () => {
    const { adapter, meter } = setup({
      ...valid,
      answers: { route: { ...valid.answers.route, choice: "forged" } },
    });
    await expect(adapter.decide(input)).rejects.toThrow("candidate");
    expect(meter.settle).toHaveBeenCalledWith(
      "reservation",
      decisionsUsageUnits(100),
    );
  });
  it("charges unknown outcomes conservatively", async () => {
    const { adapter, meter, transport } = setup(valid);
    transport.mockRejectedValue(new Error("outage"));
    await expect(adapter.decide(input)).rejects.toThrow("outage");
    expect(meter.settle).toHaveBeenCalledWith("reservation", null);
  });
  it("does not dispatch after failed admission", async () => {
    const { adapter, meter, transport } = setup(valid);
    meter.reserve.mockRejectedValue(new Error("budget"));
    await expect(adapter.decide(input)).rejects.toMatchObject({
      name: "DecisionsAdmissionError",
    });
    expect(transport).not.toHaveBeenCalled();
  });
  it("defaults all rollout and data approval flags off", () => {
    const config = parseDecisionsEnvironment({});
    expect(
      Object.entries(config)
        .filter(([key]) => key.startsWith("THINKING"))
        .every(([, value]) => value === false),
    ).toBe(true);
    expect(() =>
      parseDecisionsEnvironment({ THINKING_CANVAS_DECISIONS_ENABLED: "1" }),
    ).toThrow();
  });
});

it("uses the OpenAI wire contract and charges input-only usage", async () => {
  const { createDecisionsAdapter } = await import("./decisions-adapter");
  const meter = {
    reserve: vi.fn().mockResolvedValue("wire"),
    settle: vi.fn().mockResolvedValue(undefined),
  };
  const fetch = vi.fn().mockResolvedValue(
    Response.json({
      model: "gpt-6-luna",
      answers: [
        {
          name: "route",
          type: "choice",
          choice: "action",
          confidence: 1,
          probabilities: [
            { value: "action", probability: 1 },
            { value: "none", probability: 0 },
          ],
        },
      ],
      usage: { input_tokens: 100, output_tokens: 0 },
    }),
  );
  vi.stubGlobal("fetch", fetch);
  try {
    expect(
      (await createDecisionsAdapter("synthetic-key", meter).decide(input))
        .answers.route,
    ).toMatchObject({ choice: "action" });
    const body = JSON.parse(fetch.mock.calls[0][1].body);
    expect(fetch.mock.calls[0][0]).toBe("https://api.openai.com/v1/decisions");
    expect(body.questions).toEqual([
      {
        type: "choice",
        name: "route",
        instructions: "Choose",
        choices: [
          { value: "action", description: "Action" },
          { value: "none", description: "No match" },
        ],
      },
    ]);
    expect(body).not.toHaveProperty("state");
    expect(meter.settle).toHaveBeenCalledWith("wire", decisionsUsageUnits(100));
  } finally {
    vi.unstubAllGlobals();
  }
});
it("does not turn provider refusals or duplicate answer names into an action", async () => {
  const { createDecisionsAdapter } = await import("./decisions-adapter");
  for (const answers of [
    [{ name: "route", type: "refusal" }],
    [
      { name: "route", type: "predicate", probability: 1 },
      { name: "route", type: "predicate", probability: 1 },
    ],
  ]) {
    const meter = {
      reserve: vi.fn().mockResolvedValue("wire"),
      settle: vi.fn().mockResolvedValue(undefined),
    };
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        Response.json({
          model: "gpt-6-luna",
          answers,
          usage: { input_tokens: 100, output_tokens: 0 },
        }),
      ),
    );
    try {
      await expect(
        createDecisionsAdapter("synthetic-key", meter).decide(input),
      ).rejects.toThrow();
      expect(meter.settle).toHaveBeenCalledWith(
        "wire",
        decisionsUsageUnits(100),
      );
    } finally {
      vi.unstubAllGlobals();
    }
  }
});

it("rejects a score inconsistent with its returned distribution", async () => {
  const { adapter } = setup({
    model: "gpt-6-luna",
    usage: { input_tokens: 10, output_tokens: 0 },
    answers: {
      level: {
        type: "score",
        score: 0.9,
        confidence: 1,
        legend: { 0: "low", 1: "high" },
        probabilities: { 0: 1, 1: 0 },
      },
    },
  });
  await expect(
    adapter.decide({
      ...input,
      questions: {
        level: {
          type: "score",
          instructions: "Rate",
          criteria: ["low", "high"],
        },
      },
    }),
  ).rejects.toThrow("score");
});
