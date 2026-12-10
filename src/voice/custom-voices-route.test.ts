// @vitest-environment node
import { beforeEach, afterEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  user: vi.fn(),
  service: vi.fn(),
  enabled: vi.fn(),
  load: vi.fn(),
  available: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth/session", () => ({ getAuthenticatedUser: mocks.user }));
vi.mock("@/voice/voice-server", () => ({
  voiceService: mocks.service,
  voiceEnabled: mocks.enabled,
}));
vi.mock("@/voice/custom-voices-server", () => ({
  customVoicesEnabled: mocks.available,
  loadCustomVoices: mocks.load,
}));
import { GET, POST } from "@/app/api/voice/voices/route";
const owner = "e1000000-0000-4000-8000-000000000001",
  id = "e2000000-0000-4000-8000-000000000002";
const body = {
  requestId: id,
  name: "Calm Coach",
  description: "A calm adult voice with clear speech.",
};
let rpc: ReturnType<typeof vi.fn>,
  update: ReturnType<typeof vi.fn>,
  fetchMock: ReturnType<typeof vi.fn>;
function request(value: unknown = body, origin = "https://app.test") {
  return new Request("https://cached.test/api/voice/voices", {
    method: "POST",
    headers: { host: "app.test", origin, "Content-Type": "application/json" },
    body: JSON.stringify(value),
  });
}
beforeEach(() => {
  vi.resetAllMocks();
  mocks.user.mockResolvedValue({ id: owner });
  mocks.enabled.mockReturnValue(true);
  mocks.available.mockReturnValue(true);
  mocks.load.mockResolvedValue([
    {
      id,
      name: body.name,
      description: body.description,
      status: "ready",
      providerVoiceId: "voice_private_owned",
    },
  ]);
  rpc = vi.fn().mockResolvedValue({
    data: {
      created: true,
      voice: {
        id,
        owner_id: owner,
        name: body.name,
        description: body.description,
        status: "creating",
      },
    },
    error: null,
  });
  const q = {
    eq: vi.fn(() => q),
    select: vi.fn(() => q),
    single: vi.fn(async () => ({ data: { id }, error: null })),
    then: (fn: (x: unknown) => unknown) =>
      Promise.resolve({ error: null }).then(fn),
  };
  update = vi.fn(() => q);
  mocks.service.mockReturnValue({ rpc, from: () => ({ update }) });
  fetchMock = vi
    .fn()
    .mockResolvedValue(Response.json({ id: "voice_private_owned" }));
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());
it("filters a library response to public fields and the authenticated owner", async () => {
  const response = await GET();
  const result = await response.json();
  expect(mocks.load).toHaveBeenCalledWith(owner);
  expect(result.voices[0]).not.toHaveProperty("providerVoiceId");
});
it("atomically claims a creation under the current owner before calling OpenAI", async () => {
  const response = await POST(request());
  expect(response.status).toBe(201);
  expect(rpc).toHaveBeenCalledWith("reserve_custom_voice", {
    target_owner: owner,
    target_id: id,
    target_name: body.name,
    target_description: body.description,
  });
  expect(fetchMock).toHaveBeenCalledOnce();
  expect(fetchMock.mock.calls[0][0]).toBe(
    "https://api.openai.com/v1/audio/voices",
  );
  expect(update.mock.calls[0][0]).toMatchObject({
    status: "ready",
    provider_voice_id: "voice_private_owned",
  });
});
it("never repeats a pending creation request", async () => {
  rpc.mockResolvedValue({
    data: {
      created: false,
      voice: {
        id,
        owner_id: owner,
        name: body.name,
        description: body.description,
        status: "creating",
      },
    },
    error: null,
  });
  expect((await POST(request())).status).toBe(202);
  expect(fetchMock).not.toHaveBeenCalled();
});
it("marks uncertain outcomes for reconciliation instead of retrying", async () => {
  fetchMock.mockRejectedValue(new Error("timeout"));
  const response = await POST(request());
  expect(response.status).toBe(503);
  expect((await response.json()).uncertain).toBe(true);
  expect(update.mock.calls[0][0]).toMatchObject({ status: "unknown" });
  expect(fetchMock).toHaveBeenCalledOnce();
});
it("blocks foreign origins, unsigned owners, forged owner fields and failed admission before provider work", async () => {
  expect((await POST(request(body, "https://evil.test"))).status).toBe(403);
  expect((await POST(request({ ...body, owner_id: owner }))).status).toBe(400);
  mocks.user.mockResolvedValueOnce(null);
  expect((await POST(request())).status).toBe(401);
  rpc.mockResolvedValue({ data: null, error: { code: "quota" } });
  expect((await POST(request())).status).toBe(409);
  expect(fetchMock).not.toHaveBeenCalled();
});
