import { describe, expect, it, vi } from "vitest";
import { connectLiveVoice } from "./live-webrtc";
import { DEFAULT_LIVE_SETTINGS } from "./live-protocol";
import type { RealtimeDependencies } from "./realtime-webrtc";
const canvasId = "11111111-1111-4111-8111-111111111111";
const sessionId = "22222222-2222-4222-8222-222222222222";
function harness(attachRemote = true) {
  const track = Object.assign(new EventTarget(), {
    enabled: true,
    stop: vi.fn(),
  });
  const stream = {
    getTracks: () => [track],
    getAudioTracks: () => [track],
  } as unknown as MediaStream;
  const channel = Object.assign(new EventTarget(), {
    readyState: "open",
    close: vi.fn(),
    send: vi.fn(),
  }) as unknown as RTCDataChannel;
  const peer = {
    connectionState: "connected",
    close: vi.fn(),
    addTrack: vi.fn(),
    createDataChannel: () => channel,
    createOffer: async () => ({ sdp: "offer", type: "offer" }),
    setLocalDescription: vi.fn(),
    setRemoteDescription: vi.fn(async () => {
      if (attachRemote)
        peer.ontrack?.({ streams: [stream] } as unknown as RTCTrackEvent);
      channel.dispatchEvent(
        new MessageEvent("message", {
          data: JSON.stringify({
            type: "session.started",
            session: { model: "gpt-live-1" },
          }),
        }),
      );
    }),
    ontrack: null,
    onconnectionstatechange: null,
  } as unknown as RTCPeerConnection;
  const audio = {
    autoplay: false,
    srcObject: null,
    play: vi.fn(async () => {}),
  } as unknown as HTMLAudioElement;
  const answer = new Response(
    JSON.stringify({
      id: sessionId,
      sdp: "answer",
      startedAt: "2026-09-09T13:00:00+00:00",
      expiresAt: "2026-09-09T13:10:00+00:00",
      model: "gpt-live-1",
      voice: "cedar",
      voiceSource: "script",
      reservedCents: 1000,
    }),
  );
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockImplementation(async (_url, init) => {
      if (!init?.method) {
        expect(track.enabled).toBe(false);
        return Response.json({ ready: true, ended: false });
      }
      return answer.clone();
    });
  const dependencies: RealtimeDependencies = {
    fetch,
    getUserMedia: vi.fn(async () => stream),
    createPeerConnection: () => peer,
    createAudioElement: () => audio,
  };
  return { track, stream, channel, peer, audio, fetch, dependencies };
}
describe("Live supervised lifecycle", () => {
  it("waits for a remote track arriving after supervision is ready", async () => {
    const h = harness(false);
    const connecting = connectLiveVoice(
      canvasId,
      DEFAULT_LIVE_SETTINGS,
      vi.fn(),
      vi.fn(),
      new AbortController().signal,
      undefined,
      undefined,
      h.dependencies,
    );
    await vi.waitFor(() => expect(h.fetch).toHaveBeenCalledTimes(2));
    expect(h.audio.play).not.toHaveBeenCalled();
    expect(h.track.enabled).toBe(false);
    expect(h.channel.send).not.toHaveBeenCalled();
    h.peer.ontrack?.({ streams: [h.stream] } as unknown as RTCTrackEvent);
    const active = await connecting;
    expect(h.audio.play).toHaveBeenCalledOnce();
    active.close();
  });
  it("withholds the greeting and microphone until unmuted audio playback starts", async () => {
    const h = harness();
    const events = vi.fn();
    let playing!: () => void;
    const playback = new Promise<void>((resolve) => {
      playing = resolve;
    });
    const play = vi.mocked(h.audio.play).mockImplementation(() => playback);
    const connecting = connectLiveVoice(
      canvasId,
      DEFAULT_LIVE_SETTINGS,
      events,
      vi.fn(),
      new AbortController().signal,
      undefined,
      undefined,
      h.dependencies,
    );
    await vi.waitFor(() => expect(play).toHaveBeenCalledOnce());
    expect(h.audio.srcObject).toBe(h.stream);
    expect(h.audio.muted).toBe(false);
    expect(h.track.enabled).toBe(false);
    expect(h.channel.send).not.toHaveBeenCalled();
    expect(events).not.toHaveBeenCalledWith({ type: "playback.started" });
    expect(events).not.toHaveBeenCalledWith({ type: "greeting.requested" });
    playing();
    const active = await connecting;
    expect(h.track.enabled).toBe(true);
    expect(h.channel.send).toHaveBeenCalledOnce();
    expect(events.mock.calls.map(([event]) => event.type)).toEqual([
      "playback.remote_attached",
      "session.started",
      "playback.started",
      "greeting.requested",
    ]);
    active.close();
  });
  it("releases the microphone and closes the call when playback is denied", async () => {
    const h = harness();
    vi.mocked(h.audio.play).mockRejectedValue(
      new DOMException("Denied", "NotAllowedError"),
    );
    await expect(
      connectLiveVoice(
        canvasId,
        DEFAULT_LIVE_SETTINGS,
        vi.fn(),
        vi.fn(),
        new AbortController().signal,
        undefined,
        undefined,
        h.dependencies,
      ),
    ).rejects.toThrow("Audio playback was blocked");
    expect(h.track.enabled).toBe(false);
    expect(h.track.stop).toHaveBeenCalledOnce();
    expect(h.channel.send).not.toHaveBeenCalledWith(
      expect.stringContaining("voice-ready-"),
    );
    expect(h.fetch).toHaveBeenLastCalledWith(
      expect.any(String),
      expect.objectContaining({ method: "DELETE" }),
    );
  });
  it("cancels a pending playback start without later triggering a greeting", async () => {
    const h = harness();
    let playing!: () => void;
    vi.mocked(h.audio.play).mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          playing = resolve;
        }),
    );
    const controller = new AbortController();
    const connecting = connectLiveVoice(
      canvasId,
      DEFAULT_LIVE_SETTINGS,
      vi.fn(),
      vi.fn(),
      controller.signal,
      undefined,
      undefined,
      h.dependencies,
    );
    const rejected = expect(connecting).rejects.toThrow(
      "before audio was ready",
    );
    await vi.waitFor(() => expect(h.audio.play).toHaveBeenCalledOnce());
    controller.abort();
    await rejected;
    playing();
    await Promise.resolve();
    expect(h.track.enabled).toBe(false);
    expect(h.channel.send).not.toHaveBeenCalledWith(
      expect.stringContaining("voice-ready-"),
    );
  });
  it("negotiates media before polling supervisor readiness and keeps input muted until ready", async () => {
    const h = harness();
    const original = h.fetch.getMockImplementation()!;
    let checks = 0;
    h.fetch.mockImplementation(async (url, init) => {
      if (!init?.method) {
        expect(h.peer.setRemoteDescription).toHaveBeenCalledWith({
          type: "answer",
          sdp: "answer",
        });
        expect(h.track.enabled).toBe(false);
        expect(h.channel.send).not.toHaveBeenCalled();
        return Response.json({ ready: ++checks > 1, ended: false });
      }
      return original(url, init);
    });
    const active = await connectLiveVoice(
      canvasId,
      DEFAULT_LIVE_SETTINGS,
      vi.fn(),
      vi.fn(),
      new AbortController().signal,
      undefined,
      undefined,
      h.dependencies,
    );
    expect(active.startedAt).toBe("2026-09-09T13:00:00+00:00");
    expect(checks).toBe(2);
    expect(h.track.enabled).toBe(true);
    active.close();
  });
  it("ends paid voice and reports device loss when the microphone stops producing audio", async () => {
    const h = harness();
    const onEvent = vi.fn();
    const active = await connectLiveVoice(
      canvasId,
      DEFAULT_LIVE_SETTINGS,
      onEvent,
      vi.fn(),
      new AbortController().signal,
      undefined,
      undefined,
      h.dependencies,
    );
    expect(active.voice).toBe("cedar");
    expect(active.voiceSource).toBe("script");
    onEvent.mockClear();
    h.track.dispatchEvent(new Event("ended"));
    expect(onEvent).toHaveBeenCalledWith({ type: "microphone.unavailable" });
    expect(h.track.stop).toHaveBeenCalledOnce();
    expect(h.fetch).toHaveBeenLastCalledWith(
      `/api/canvases/${canvasId}/voice?id=${sessionId}`,
      expect.objectContaining({ method: "DELETE", keepalive: true }),
    );
    expect(() => active.send({ type: "session.input_audio.unmute" })).toThrow(
      "disconnected",
    );
    // Late device notifications after cleanup cannot reopen or re-end a call.
    h.track.dispatchEvent(new Event("ended"));
    active.close();
    expect(onEvent).toHaveBeenCalledOnce();
    expect(h.track.stop).toHaveBeenCalledOnce();
  });
  it("stops late-arriving microphone tracks after cancellation without starting paid work", async () => {
    const h = harness();
    const abort = new AbortController();
    let allow!: (stream: MediaStream) => void;
    h.dependencies.getUserMedia = () =>
      new Promise((resolve) => {
        allow = resolve;
      });
    const connect = connectLiveVoice(
      canvasId,
      DEFAULT_LIVE_SETTINGS,
      vi.fn(),
      vi.fn(),
      abort.signal,
      undefined,
      undefined,
      h.dependencies,
    );
    abort.abort();
    allow(h.stream);
    await expect(connect).rejects.toThrow();
    expect(h.track.stop).toHaveBeenCalledOnce();
    expect(h.peer.close).toHaveBeenCalledOnce();
    expect(h.fetch).not.toHaveBeenCalled();
  });
  it("releases the microphone when server admission fails", async () => {
    const h = harness();
    h.fetch.mockResolvedValue(
      new Response(JSON.stringify({ error: "Allowance reserved" }), {
        status: 409,
      }),
    );
    await expect(
      connectLiveVoice(
        canvasId,
        DEFAULT_LIVE_SETTINGS,
        vi.fn(),
        vi.fn(),
        new AbortController().signal,
        undefined,
        undefined,
        h.dependencies,
      ),
    ).rejects.toThrow("Allowance reserved");
    expect(h.track.stop).toHaveBeenCalledOnce();
    expect(h.peer.close).toHaveBeenCalledOnce();
  });
  it("never enables microphone when supervision ends during bootstrap", async () => {
    const h = harness();
    const original = h.fetch.getMockImplementation()!;
    h.fetch.mockImplementation(async (url, init) => {
      if (!init?.method) return Response.json({ ready: false, ended: true });
      return original(url, init);
    });
    await expect(
      connectLiveVoice(
        canvasId,
        DEFAULT_LIVE_SETTINGS,
        vi.fn(),
        vi.fn(),
        new AbortController().signal,
        undefined,
        undefined,
        h.dependencies,
      ),
    ).rejects.toThrow("supervision ended");
    expect(h.track.enabled).toBe(false);
    expect(h.track.stop).toHaveBeenCalledOnce();
    expect(h.channel.send).toHaveBeenCalledWith(
      JSON.stringify({ type: "session.close" }),
    );
  });
  it("supports mute and idempotent leave, requesting server hangup", async () => {
    const h = harness();
    const active = await connectLiveVoice(
      canvasId,
      DEFAULT_LIVE_SETTINGS,
      vi.fn(),
      vi.fn(),
      new AbortController().signal,
      sessionId,
      undefined,
      h.dependencies,
    );
    expect(JSON.parse(String(h.fetch.mock.calls[0][1]?.body))).toHaveProperty(
      "restartOf",
      sessionId,
    );
    expect(h.track.enabled).toBe(true);
    expect(h.channel.send).toHaveBeenCalledOnce();
    expect(
      JSON.parse(String(vi.mocked(h.channel.send).mock.calls[0][0])),
    ).toEqual({
      type: "session.input_audio.unmute",
      event_id: expect.stringMatching(/^voice-ready-/),
    });
    active.mute(true);
    expect(h.track.enabled).toBe(false);
    active.mute(false);
    expect(h.track.enabled).toBe(true);
    active.close();
    active.close();
    expect(h.track.stop).toHaveBeenCalledOnce();
    expect(h.fetch).toHaveBeenLastCalledWith(
      `/api/canvases/${canvasId}/voice?id=${sessionId}`,
      expect.objectContaining({ method: "DELETE", keepalive: true }),
    );
    expect(() => active.send({ type: "response.create" })).toThrow(
      "disconnected",
    );
  });
  it("reports a brief browser outage and recovery without ending the supervised call", async () => {
    const h = harness();
    const onState = vi.fn();
    const active = await connectLiveVoice(
      canvasId,
      DEFAULT_LIVE_SETTINGS,
      vi.fn(),
      onState,
      new AbortController().signal,
      undefined,
      undefined,
      h.dependencies,
    );
    onState.mockClear();
    window.dispatchEvent(new Event("offline"));
    expect(onState).toHaveBeenCalledWith("disconnected");
    expect(h.track.stop).not.toHaveBeenCalled();
    window.dispatchEvent(new Event("online"));
    expect(onState).toHaveBeenLastCalledWith("connected");
    expect(h.fetch).toHaveBeenCalledTimes(2);
    active.close();
    onState.mockClear();
    window.dispatchEvent(new Event("offline"));
    window.dispatchEvent(new Event("online"));
    expect(onState).not.toHaveBeenCalled();
  });
});

it("leaves correlated context rejection to the supervisor while forwarding unrelated provider errors", async () => {
  const h = harness();
  const onEvent = vi.fn();
  const active = await connectLiveVoice(
    canvasId,
    DEFAULT_LIVE_SETTINGS,
    onEvent,
    vi.fn(),
    new AbortController().signal,
    undefined,
    undefined,
    h.dependencies,
  );
  onEvent.mockClear();
  const send = (event: unknown) =>
    h.channel.dispatchEvent(
      new MessageEvent("message", { data: JSON.stringify(event) }),
    );
  for (const prefix of ["context", "state"])
    send({
      type: "error",
      error: {
        client_event_id: `native-${prefix}:00000000-0000-4000-8000-000000000001`,
      },
    });
  expect(onEvent).not.toHaveBeenCalled();
  expect(h.peer.close).not.toHaveBeenCalled();
  send({ type: "error", error: { client_event_id: "ordinary-command" } });
  send({ type: "error", error: { client_event_id: "native-context:invalid" } });
  send({ type: "error", error: { code: "server_error" } });
  expect(onEvent).toHaveBeenCalledTimes(3);
  active.close();
});
