import { beforeEach, expect, it, vi } from "vitest";
import { DEFAULT_LIVE_SETTINGS as defaults } from "./live-protocol";
import { readVoiceSettings, writeVoiceSettings } from "./scoped-voice-settings";
const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  role: vi.fn(),
  client: vi.fn(),
}));
vi.mock("@/lib/auth/session", () => ({ getAuthenticatedUser: mocks.auth }));
vi.mock("@/lib/auth/canvas-access", () => ({ getCanvasRole: mocks.role }));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.client }));
import { GET, PUT } from "@/app/api/voice/settings/route";
const a = "00000000-0000-4000-8000-000000000001",
  b = "00000000-0000-4000-8000-000000000002";
beforeEach(() => {
  vi.resetAllMocks();
  mocks.auth.mockResolvedValue({ id: "owner" });
  mocks.role.mockResolvedValue("owner");
});
function request(canvas: string, settings = defaults) {
  return new Request(`https://app.test/api/voice/settings?canvasId=${canvas}`, {
    method: "PUT",
    headers: { origin: "https://app.test", "content-type": "application/json" },
    body: JSON.stringify(settings),
  });
}
it("rejects inaccessible and invalid canvases before reading or writing settings", async () => {
  mocks.role.mockResolvedValue(null);
  expect(
    (
      await GET(
        new Request(`https://app.test/api/voice/settings?canvasId=${a}`),
      )
    ).status,
  ).toBe(403);
  expect((await PUT(request(a))).status).toBe(403);
  expect((await PUT(request("not-a-uuid"))).status).toBe(400);
  expect(mocks.client).not.toHaveBeenCalled();
});
it("retries a conflicting save and preserves the other canvas's concurrent prompt edit", async () => {
  let stored: unknown = writeVoiceSettings(
    null,
    { ...defaults, greeting: "Original A" },
    a,
  );
  let updates = 0;
  mocks.client.mockResolvedValue({
    from: () => {
      let mode = "read",
        next: unknown;
      const q = {
        select: () =>
          mode === "read"
            ? q
            : Promise.resolve().then(() => {
                updates++;
                if (updates === 1) {
                  stored = writeVoiceSettings(
                    stored,
                    { ...defaults, greeting: "Concurrent B" },
                    b,
                  );
                  return { data: [], error: null };
                }
                stored = next;
                return { data: [{ user_id: "owner" }], error: null };
              }),
        eq: () => q,
        maybeSingle: async () => ({ data: { settings: stored }, error: null }),
        update: (value: { settings: unknown }) => {
          mode = "update";
          next = value.settings;
          return q;
        },
      };
      return q;
    },
  });
  expect(
    (await PUT(request(a, { ...defaults, greeting: "New A" }))).status,
  ).toBe(204);
  expect(updates).toBe(2);
  expect(readVoiceSettings(stored, a).greeting).toBe("New A");
  expect(readVoiceSettings(stored, b).greeting).toBe("Concurrent B");
  const response = await GET(
    new Request(`https://app.test/api/voice/settings?canvasId=${b}`),
  );
  expect((await response.json()).settings.greeting).toBe("Concurrent B");
});
