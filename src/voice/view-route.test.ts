// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
const mock = vi.hoisted(() => ({
  authorize: vi.fn(),
  service: vi.fn(),
  load: vi.fn(),
  publish: vi.fn(),
  enabled: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/voice/voice-server", () => ({
  authorizeVoice: mock.authorize,
  voiceService: mock.service,
  supervisorSignature: vi.fn(),
  voiceEnabled: mock.enabled,
  voiceProvider: vi.fn(),
}));
vi.mock("@/voice/load-session-instructions", () => ({
  loadSessionInstructions: mock.load,
}));
vi.mock("@/voice/view-broadcast", () => ({
  publishInstructionView: mock.publish,
}));
import { POST, PATCH } from "@/app/api/canvases/[canvasId]/voice/route";
const id = "00000000-0000-4000-8000-000000000001";
const frame = { x: 0, y: 0, width: 100, height: 100, sceneId: null };
const view = {
  frame,
  revision: 3,
  sourceSequence: 4,
  fullyVisibleNoteIds: [],
  legacyNoteCandidateIds: [],
  complete: true,
};
let filters: unknown[][];
beforeEach(() => {
  vi.resetAllMocks();
  filters = [];
  vi.stubEnv("OPENAI_API_KEY", "synthetic-test-key");
  mock.authorize.mockResolvedValue({ id: "owner" });
  const q = {
    select: () => q,
    eq: (...args: unknown[]) => {
      filters.push(args);
      return q;
    },
    is: (...args: unknown[]) => {
      filters.push(args);
      return q;
    },
    maybeSingle: vi.fn().mockResolvedValue({ data: { id }, error: null }),
  };
  mock.service.mockReturnValue({ from: () => q });
  mock.load.mockResolvedValue({ view });
});
function request(
  body: unknown = { id, canvasView: frame, viewRevision: 3 },
  origin = "https://app.test",
) {
  return new Request(`https://app.test/api/canvases/${id}/voice`, {
    method: "PATCH",
    headers: { origin, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}
const context = { params: Promise.resolve({ canvasId: id }) };
it("authenticates the live session and publishes canonical eligibility rather than client IDs", async () => {
  const response = await PATCH(request(), context);
  expect(response.status).toBe(200);
  expect(filters).toEqual([
    ["id", id],
    ["canvas_id", id],
    ["user_id", "owner"],
    ["api_kind", "live"],
  ]);
  expect(mock.load).toHaveBeenCalledWith(id, expect.any(Object), frame, 3);
  expect(mock.publish).toHaveBeenCalledWith(
    mock.service.mock.results[0].value,
    expect.anything(),
    id,
    view,
    { cookie: "", at: expect.any(Number) },
    undefined,
  );
  expect(await response.json()).toEqual({
    revision: 3,
    visibleCount: 0,
    complete: true,
  });
});
it("rejects cross-origin, invalid and unauthorized updates before publishing", async () => {
  expect(
    (await PATCH(request(undefined, "https://other.test"), context)).status,
  ).toBe(403);
  expect(
    (
      await PATCH(
        request({ id, canvasView: { ...frame, width: 0 }, viewRevision: 3 }),
        context,
      )
    ).status,
  ).toBe(400);
  mock.authorize.mockResolvedValue(null);
  expect((await PATCH(request(), context)).status).toBe(403);
  expect(mock.publish).not.toHaveBeenCalled();
});
it("forwards fresh request credentials only to the service publisher, never into the browser response", async () => {
  const req = request();
  req.headers.set("cookie", "preview=synthetic-renewed");
  const response = await PATCH(req, context);
  expect(response.status).toBe(200);
  expect(mock.publish).toHaveBeenCalledWith(
    expect.anything(),
    expect.anything(),
    id,
    view,
    { cookie: "preview=synthetic-renewed", at: expect.any(Number) },
    undefined,
  );
  expect(await response.text()).not.toContain("synthetic-renewed");
});
it("rejects an inactive or foreign session and fails closed on incomplete source loading", async () => {
  mock.service.mockReturnValueOnce({
    from: () => {
      const q = {
        select: () => q,
        eq: () => q,
        is: () => q,
        maybeSingle: async () => ({ data: null, error: null }),
      };
      return q;
    },
  });
  expect((await PATCH(request(), context)).status).toBe(403);
  mock.load.mockRejectedValue(new Error("Source incomplete"));
  expect((await PATCH(request(), context)).status).toBe(503);
  expect(mock.publish).not.toHaveBeenCalled();
});

it("rejects a conflicting script voice before budget reservation or paid provider startup", async () => {
  const { DEFAULT_LIVE_SETTINGS } = await import("./live-protocol");
  mock.enabled.mockReturnValue(true);
  mock.load.mockResolvedValue({
    greeting: "Follow the visible Agent Script",
    instructions: "Converse",
    goodbye: "Bye",
    sequence: 4,
    referencesComplete: true,
    view: { ...view, fullyVisibleNoteIds: [id] },
    references: [
      { id, type: "shape", text: "Agent Script\nVoice: Cedar\nVoice: Ash" },
    ],
  });
  const response = await POST(
    new Request(`https://app.test/api/canvases/${id}/voice`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sdp: "offer",
        settings: DEFAULT_LIVE_SETTINGS,
        canvasView: frame,
      }),
    }),
    context,
  );
  expect(response.status).toBe(400);
  expect((await response.json()).error).toContain("different voices");
  expect(mock.service).not.toHaveBeenCalled();
});

it("distinguishes an owned ended session from lost authorization", async () => {
  mock.service.mockReturnValueOnce({
    from: () => {
      const q = {
        select: () => q,
        eq: () => q,
        maybeSingle: async () => ({
          data: { id, ended_at: "2026-10-22T07:24:21Z" },
          error: null,
        }),
      };
      return q;
    },
  });
  const response = await PATCH(request(), context);
  expect(response.status).toBe(410);
  expect(await response.json()).toEqual({ error: "voice_session_ended" });
  expect(mock.publish).not.toHaveBeenCalled();
});

it("accepts a view update on the public host when the adapter retained another hostname", async () => {
  const response = await PATCH(
    new Request(`https://first-request.test/api/canvases/${id}/voice`, {
      method: "PATCH",
      headers: {
        host: "app.test",
        origin: "https://app.test",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ id, canvasView: frame, viewRevision: 3 }),
    }),
    context,
  );
  expect(response.status).toBe(200);
  expect(mock.publish).toHaveBeenCalledOnce();
});
it("checks the browser control path without reserving a session, starting a provider or writing data", async () => {
  const { OPTIONS } = await import("@/app/api/canvases/[canvasId]/voice/route");
  const response = await OPTIONS(
    new Request("https://earlier.test/api/voice", {
      method: "OPTIONS",
      headers: { host: "app.test", origin: "https://app.test" },
    }),
    context,
  );
  expect(response.status).toBe(204);
  expect(mock.authorize).toHaveBeenCalledWith(id);
  expect(mock.service).not.toHaveBeenCalled();
  expect(mock.load).not.toHaveBeenCalled();
  expect(mock.publish).not.toHaveBeenCalled();
  expect(
    (await OPTIONS(request(undefined, "https://other.test"), context)).status,
  ).toBe(403);
  mock.authorize.mockResolvedValue(null);
  expect((await OPTIONS(request(), context)).status).toBe(403);
});
