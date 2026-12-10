// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from "vitest";
const mock = vi.hoisted(() => ({
  authorize: vi.fn(),
  service: vi.fn(),
  provider: vi.fn(),
  load: vi.fn(),
  end: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/voice/voice-server", () => ({
  authorizeVoice: mock.authorize,
  voiceService: mock.service,
  voiceProvider: mock.provider,
  voiceEnabled: () => true,
  supervisorSignature: () => "synthetic-signature",
}));
vi.mock("@/voice/load-session-instructions", () => ({
  loadSessionInstructions: mock.load,
}));
vi.mock("@/voice/custom-voices-server", () => ({
  loadCustomVoices: async () => [],
}));
vi.mock("@/voice/end-voice-call", () => ({ endVoiceCall: mock.end }));
import { POST } from "@/app/api/canvases/[canvasId]/voice/route";
import { DEFAULT_LIVE_SETTINGS } from "./live-protocol";
const canvasId = "11111111-1111-4111-8111-111111111111";
const expiry = "2026-10-24T08:00:00.000Z";
let rpc: ReturnType<typeof vi.fn>;
let startup: Record<string, unknown>;
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("THINKING_CANVAS_VOICE_USAGE_POLICY", "owner_managed");
  vi.stubEnv("THINKING_CANVAS_VOICE_RENEWAL_ENABLED", "true");
  vi.stubEnv("VOICE_DEPLOY_ORIGIN", "https://app.test");
  mock.authorize.mockResolvedValue({ id: "owner" });
  mock.load.mockResolvedValue({
    greeting: DEFAULT_LIVE_SETTINGS.greeting,
    instructions: DEFAULT_LIVE_SETTINGS.instructions,
    goodbye: DEFAULT_LIVE_SETTINGS.goodbye,
    references: [],
    referencesComplete: true,
    sequence: 0,
  });
  startup = {
    worker_started_at: "2026-10-24T06:00:00.000Z",
    supervisor_ready: false,
    ended_at: null,
    expires_at: expiry,
    provider_expires_at: expiry,
    wrap_up_at: null,
  };
  rpc = vi.fn(async (name: string) => ({
    data:
      name === "reserve_renewable_live_voice"
        ? {
            accounting_version: 3,
            worker_protocol: 2,
            reserved_cents: 0,
            expires_at: expiry,
            wrap_up_at: null,
          }
        : null,
    error: null,
  }));
  mock.service.mockReturnValue({
    rpc,
    from: () => {
      const q = {
        select: () => q,
        update: () => q,
        eq: () => q,
        is: () => q,
        lt: () => q,
        not: () => q,
        limit: async () => ({ data: [], error: null }),
        maybeSingle: async () => ({ data: null, error: null }),
        single: async () => ({ data: startup, error: null }),
        then: (resolve: (value: unknown) => unknown) =>
          Promise.resolve({ error: null }).then(resolve),
      };
      return q;
    },
  });
  mock.provider.mockReturnValue({
    live: {
      create: vi.fn(async () => ({
        session: { id: "synthetic-call" },
        transport: { sdp: "answer" },
      })),
    },
  });
  mock.end.mockResolvedValue(true);
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(null, { status: 202 })),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
const request = () =>
  new Request(`https://app.test/api/canvases/${canvasId}/voice`, {
    method: "POST",
    headers: { origin: "https://app.test", "Content-Type": "application/json" },
    body: JSON.stringify({ sdp: "offer", settings: DEFAULT_LIVE_SETTINGS }),
  });
const context = { params: Promise.resolve({ canvasId }) };
it("returns SDP with actual expiry before the media-dependent probe is ready", async () => {
  const response = await POST(request(), context);
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
    sdp: "answer",
    expiresAt: expiry,
    renewable: true,
    reservedCents: 0,
  });
  expect(mock.end).not.toHaveBeenCalled();
});
it.each([true, false])(
  "reports confirmed cleanup accurately without a monetary reservation (confirmed=%s)",
  async (confirmed) => {
    startup.ended_at = "2026-10-24T06:00:05.000Z";
    mock.end.mockResolvedValue(confirmed);
    const response = await POST(request(), context);
    expect(response.status).toBe(502);
    const { error } = await response.json();
    expect(error).not.toContain("reserved");
    expect(error).toContain(
      confirmed
        ? "failed session has been closed"
        : "cleanup could not yet be confirmed",
    );
    expect(
      rpc.mock.calls.some(([name]) => name === "finish_live_voice_test"),
    ).toBe(confirmed);
  },
);

it("creates documented native delegation and carries its context into the signed worker startup", async () => {
  vi.stubEnv("THINKING_CANVAS_NATIVE_DECISIONS_ENABLED", "true");
  vi.stubEnv("THINKING_CANVAS_DECISIONS_ENABLED", "true");
  vi.stubEnv("THINKING_CANVAS_DECISIONS_DATA_APPROVED", "true");
  const post = vi.fn(async () => ({
    session: { id: "native-synthetic" },
    transport: { sdp: "answer" },
  }));
  mock.provider.mockReturnValue({ post, live: { create: vi.fn() } });
  const response = await POST(request(), context);
  expect(response.status).toBe(200);
  expect(post).toHaveBeenCalledWith(
    "/live/sessions",
    expect.objectContaining({
      body: expect.objectContaining({
        session: expect.objectContaining({
          delegation: expect.objectContaining({
            type: "decisions",
            decisions: expect.objectContaining({ model: "gpt-6-luna" }),
          }),
        }),
      }),
    }),
  );
  const supervisor = vi
    .mocked(fetch)
    .mock.calls.find(([url]) =>
      String(url).includes("voice-supervisor-background"),
    );
  expect(supervisor).toBeDefined();
  expect(JSON.parse(String(supervisor![1]!.body)).nativeSnapshot).toMatchObject(
    { sequence: 0, selectedIds: [], previousTargetIds: [] },
  );
});
