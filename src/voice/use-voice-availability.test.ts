import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  readVoiceAvailability,
  useVoiceAvailability,
} from "./use-voice-availability";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
const ready = () => Response.json({ enabled: true, build: "test" });

describe("voice availability recovery", () => {
  it("retries a temporary gateway failure without requiring a page refresh", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(new Response("Bad gateway", { status: 502 }))
      .mockResolvedValueOnce(ready());
    vi.stubGlobal("fetch", fetch);
    expect(
      await readVoiceAvailability("canvas", new AbortController().signal),
    ).toMatchObject({ enabled: true });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls[0][1]).toMatchObject({ cache: "no-store" });
  });
  it.each([401, 403])(
    "does not retry or bypass an authorization rejection (%s)",
    async (status) => {
      const fetch = vi
        .fn()
        .mockResolvedValue(Response.json({ error: "denied" }, { status }));
      vi.stubGlobal("fetch", fetch);
      const result = await readVoiceAvailability(
        "canvas",
        new AbortController().signal,
      );
      expect(result.enabled).toBe(false);
      expect(result.reason).toContain(
        status === 401 ? "sign in" : "editor access",
      );
      expect(fetch).toHaveBeenCalledOnce();
    },
  );
  it("bounds network retries and does not guess that preview access expired", async () => {
    const fetch = vi.fn().mockRejectedValue(new TypeError("offline"));
    vi.stubGlobal("fetch", fetch);
    const result = await readVoiceAvailability(
      "canvas",
      new AbortController().signal,
    );
    expect(result.reason).toContain("temporarily unavailable");
    expect(fetch).toHaveBeenCalledTimes(2);
  });
  it("rechecks a stale denial on demand and clears its displayed error after recovery", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({ error: "denied" }, { status: 403 }),
      )
      .mockResolvedValueOnce(ready());
    vi.stubGlobal("fetch", fetch);
    const { result } = renderHook(() => useVoiceAvailability("canvas"));
    await waitFor(() =>
      expect(result.current.availability.reason).toContain("editor access"),
    );
    act(() => result.current.setAccessError("Earlier denial"));
    await act(async () => {
      await result.current.check();
    });
    expect(result.current.availability.enabled).toBe(true);
    expect(result.current.accessError).toBe("");
  });
  it("coalesces concurrent checks and cancels pending work on unmount", async () => {
    let signal!: AbortSignal;
    const fetch = vi.fn(
      (_url, options) =>
        new Promise<Response>((_resolve, reject) => {
          signal = options.signal;
          signal.addEventListener("abort", () => reject(new Error("aborted")));
        }),
    );
    vi.stubGlobal("fetch", fetch);
    const { result, unmount } = renderHook(() =>
      useVoiceAvailability("canvas"),
    );
    const first = result.current.check();
    expect(result.current.check()).toBe(first);
    unmount();
    await first;
    expect(signal.aborted).toBe(true);
    expect(fetch).toHaveBeenCalledOnce();
  });
});

it("recognizes a preview redirect without following cross-origin sign-in through fetch", async () => {
  const fetch = vi.fn().mockResolvedValue(new Response(null, { status: 302 }));
  vi.stubGlobal("fetch", fetch);
  const result = await readVoiceAvailability(
    "canvas",
    new AbortController().signal,
  );
  expect(result.needsPreviewAccess).toBe(true);
  expect(fetch.mock.calls[0][1].redirect).toBe("manual");
});
it("renews preview access in a separate window and closes it after recovery", async () => {
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 302 }))
      .mockResolvedValue(ready()),
  );
  const popup = { closed: false, close: vi.fn() };
  const open = vi
    .spyOn(window, "open")
    .mockReturnValue(popup as unknown as Window);
  const originalUrl = window.location.href;
  const { result } = renderHook(() => useVoiceAvailability("canvas"));
  await waitFor(() =>
    expect(result.current.availability.needsPreviewAccess).toBe(true),
  );
  expect(open).not.toHaveBeenCalled();
  await act(async () => {
    expect((await result.current.renewPreviewAccess()).enabled).toBe(true);
  });
  expect(open).toHaveBeenCalledWith(
    "/voice-access",
    "thinking-canvas-preview-access",
    expect.any(String),
  );
  expect(popup.close).toHaveBeenCalledOnce();
  expect(window.location.href).toBe(originalUrl);
  expect(result.current.accessError).toBe("");
});
it("does not admit a paid session when currently valid preview access will expire mid-conversation", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(
      Response.json(
        {
          enabled: true,
          previewAccessUrl:
            "https://app.netlify.com/edge-access?domain=preview.netlify.app",
        },
        { headers: { "Netlify-Site-Protection-Expires-In": "27" } },
      ),
    ),
  );
  const result = await readVoiceAvailability(
    "canvas",
    new AbortController().signal,
  );
  expect(result).toMatchObject({ enabled: false, needsPreviewAccess: true });
  expect(result.reason).toContain("expire during a voice session");
  expect(result.previewAccessUrl).toContain("app.netlify.com");
});

it("verifies the real browser control request before making voice available", async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json({ enabled: true, viewOriginCheck: true }),
    )
    .mockResolvedValueOnce(new Response(null, { status: 204 }));
  vi.stubGlobal("fetch", fetch);
  expect(
    await readVoiceAvailability("canvas", new AbortController().signal),
  ).toMatchObject({ enabled: true, viewOriginVerified: true });
  expect(fetch.mock.calls[1][1]).toMatchObject({
    method: "OPTIONS",
    redirect: "manual",
  });
  expect(fetch.mock.calls.every((call) => call[1]?.method !== "POST")).toBe(
    true,
  );
});
it("blocks microphone admission when GET works but the browser control request is rejected", async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json({ enabled: true, viewOriginCheck: true }),
    )
    .mockResolvedValueOnce(
      Response.json({ error: "voice_origin_rejected" }, { status: 403 }),
    );
  vi.stubGlobal("fetch", fetch);
  const result = await readVoiceAvailability(
    "canvas",
    new AbortController().signal,
  );
  expect(result.enabled).toBe(false);
  expect(result.reason).toContain("Voice has not started");
  expect(fetch).toHaveBeenCalledTimes(2);
});
