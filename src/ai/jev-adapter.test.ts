import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { JevAdapter } from "./jev-adapter";
import { jevUsageUnits, parseJevEnvironment } from "./jev-config";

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
  return { adapter: new JevAdapter(meter, transport), meter, transport };
}
const valid = {
  model: "jev-1.13.0",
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
describe("metered Jev boundary", () => {
  it("settles usage and returns typed decisions", async () => {
    const { adapter, meter } = setup(valid);
    expect((await adapter.decide(input)).answers.route).toMatchObject({
      choice: "action",
    });
    expect(meter.settle).toHaveBeenCalledWith(
      "reservation",
      jevUsageUnits(100),
    );
  });
  it("blocks participant content before reservation or dispatch", async () => {
    const { adapter, meter, transport } = setup(valid);
    await expect(
      adapter.decide({ ...input, dataClass: "participant" }),
    ).rejects.toThrow("data review");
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
      jevUsageUnits(100),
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
      name: "JevAdmissionError",
    });
    expect(transport).not.toHaveBeenCalled();
  });
  it("defaults all rollout and data approval flags off", () => {
    const config = parseJevEnvironment({});
    expect(
      Object.entries(config)
        .filter(([key]) => key.startsWith("THINKING"))
        .every(([, value]) => value === false),
    ).toBe(true);
    expect(() =>
      parseJevEnvironment({ THINKING_CANVAS_JEV_ENABLED: "1" }),
    ).toThrow();
  });
});
