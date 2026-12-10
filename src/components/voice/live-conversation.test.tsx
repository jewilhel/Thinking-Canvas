import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { connectLiveVoice } from "@/voice/live-webrtc";
import { receiveVoiceTaskFailure } from "@/voice/task-failure-notices";
import { LiveVoice } from "./live-conversation";

vi.mock("@/voice/live-webrtc", () => ({ connectLiveVoice: vi.fn() }));
vi.mock("@/voice/use-voice-availability", () => ({
  useVoiceAvailability: () => ({
    availability: { enabled: true, renewable: true },
    check: async () => ({ enabled: true }),
    setAccessError: vi.fn(),
  }),
}));
vi.mock("@/components/canvas/workspace-panel", () => ({
  WorkspacePanel: ({ children }: { children: ReactNode }) => (
    <section>{children}</section>
  ),
}));
vi.mock("./voice-control-button", () => ({
  VoiceControlButton: ({
    active,
    status,
    elapsedSeconds,
    onAction,
    onSettings,
  }: {
    active: boolean;
    status: string;
    elapsedSeconds?: number;
    onAction: (button: HTMLButtonElement) => void;
    onSettings: (button: HTMLButtonElement) => void;
  }) => (
    <>
      <span data-testid="voice-control-state">{status}</span>
      {active && <span data-testid="voice-elapsed">{elapsedSeconds}</span>}
      <button onClick={(e) => onAction(e.currentTarget)}>
        {active ? "Stop test voice" : "Start test voice"}
      </button>
      <button onClick={(e) => onSettings(e.currentTarget)}>
        Test settings
      </button>
    </>
  ),
}));
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

it("does not redisplay a dismissed worker failure or start new calls while polling cleanup", async () => {
  let failed = false,
    polls = 0,
    cleanups = 0;
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url.includes("/voice?id=")) {
      if (init?.method === "DELETE") {
        cleanups++;
        return new Response(null, { status: 202 });
      }
      polls++;
      return Response.json({
        ended: failed,
        settled: false,
        reason: failed ? "worker_supervision_lost" : null,
      });
    }
    return Response.json({});
  });
  vi.stubGlobal("fetch", fetchMock);
  const close = vi.fn();
  vi.mocked(connectLiveVoice).mockResolvedValue({
    id: crypto.randomUUID(),
    expiresAt: new Date(Date.now() + 600_000).toISOString(),
    model: "gpt-live-1",
    send: vi.fn(),
    mute: vi.fn(),
    close,
  });
  const controls = document.createElement("div");
  document.body.append(controls);
  const view = render(
    <LiveVoice
      canvasId="test"
      userId="test"
      controlTarget={controls}
      canSaveTranscript
      onSaveTranscript={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByText("Start test voice"));
  fireEvent.click(await screen.findByText("Allow microphone and start"));
  await screen.findByText("Stop test voice");
  failed = true;
  await waitFor(
    () =>
      expect(screen.getByRole("alert").textContent).toContain(
        "could not be renewed",
      ),
    { timeout: 3000 },
  );
  expect(cleanups).toBe(1);
  expect(close).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByText("Dismiss"));
  const previous = polls;
  await waitFor(() => expect(polls).toBeGreaterThan(previous), {
    timeout: 3000,
  });
  expect(screen.queryByRole("alert")).toBeNull();
  expect(cleanups).toBe(1);
  expect(connectLiveVoice).toHaveBeenCalledOnce();
  view.unmount();
  controls.remove();
}, 9000);

it("returns to ended on microphone loss and preserves captured text for an explicit save", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({})),
  );
  const close = vi.fn();
  const save = vi.fn();
  vi.mocked(connectLiveVoice).mockResolvedValue({
    id: crypto.randomUUID(),
    expiresAt: new Date(Date.now() + 600_000).toISOString(),
    model: "gpt-live-1",
    send: vi.fn(),
    mute: vi.fn(),
    close,
  });
  const controls = document.createElement("div");
  document.body.append(controls);
  const view = render(
    <LiveVoice
      canvasId="test"
      userId="test"
      controlTarget={controls}
      canSaveTranscript
      onSaveTranscript={save}
    />,
  );
  fireEvent.click(screen.getByText("Start test voice"));
  fireEvent.click(await screen.findByText("Allow microphone and start"));
  await waitFor(() =>
    expect(screen.getByTestId("voice-control-state").textContent).toBe(
      "Connected",
    ),
  );
  act(() => {
    const receive = vi.mocked(connectLiveVoice).mock.calls[0][2];
    receive({
      type: "session.input_transcript.delta",
      event_id: "before-device-loss",
      delta: "Captured before the microphone disconnected.",
      start_ms: 0,
      end_ms: 100,
    });
    receive({
      type: "session.output_transcript.delta",
      event_id: "ack-before-device-loss",
      delta: "Private spoken acknowledgment.",
      start_ms: 110,
      end_ms: 160,
    });
    receive({ type: "microphone.unavailable" });
  });
  expect(screen.getByTestId("voice-control-state").textContent).toBe("Ended");
  expect(screen.getByRole("alert").textContent).toContain("typed comments");
  expect(close).toHaveBeenCalledOnce();
  expect(save).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("Test settings"));
  fireEvent.click(screen.getByText("View latest timing"));
  const timingText = (
    screen.getByLabelText("Latest timing record") as HTMLTextAreaElement
  ).value;
  const timingRecord = JSON.parse(timingText);
  expect(timingRecord.serverSessionId).toBe(
    vi.mocked(connectLiveVoice).mock.results[0].value
      ? (await vi.mocked(connectLiveVoice).mock.results[0].value).id
      : undefined,
  );
  expect(timingRecord.events.map((e: { phase: string }) => e.phase)).toEqual([
    "caption_arrival",
    "output_caption_arrival",
    "session_ended",
  ]);
  expect(timingText).not.toContain(
    "Captured before the microphone disconnected.",
  );
  expect(timingText).not.toContain("Private spoken acknowledgment.");
  fireEvent.click(screen.getByText("Save selected conversation"));
  fireEvent.click(
    screen.getByText("Save partial transcript as canvas document"),
  );
  expect(save.mock.calls[0][0]).toContain(
    "Captured before the microphone disconnected.",
  );
  view.unmount();
  controls.remove();
});

it("shows task failures with settings closed, preserves later success, and does not repeat dismissed failures", async () => {
  let failedTaskId: string | null = null;
  let polls = 0;
  const fetchMock = vi.fn(async (url: string) => {
    if (url.includes("/voice?id=")) {
      polls++;
      return Response.json({
        failedTaskId,
        // The next request can finish before the status poll sees the failure.
        taskStatus: "completed",
        backendPending: false,
      });
    }
    return Response.json({});
  });
  vi.stubGlobal("fetch", fetchMock);
  const close = vi.fn();
  const send = vi.fn();
  vi.mocked(connectLiveVoice).mockResolvedValue({
    id: crypto.randomUUID(),
    expiresAt: new Date(Date.now() + 600_000).toISOString(),
    model: "gpt-live-1",
    send,
    mute: vi.fn(),
    close,
  });
  const controls = document.createElement("div");
  document.body.append(controls);
  const view = render(
    <LiveVoice
      canvasId="test"
      userId="test"
      controlTarget={controls}
      canSaveTranscript
      onSaveTranscript={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByText("Start test voice"));
  fireEvent.click(await screen.findByText("Allow microphone and start"));
  await screen.findByText("Stop test voice");
  failedTaskId = "first-failure";
  await waitFor(() => expect(screen.getByRole("alert")).toBeTruthy(), {
    timeout: 3000,
  });
  expect(screen.getByRole("alert").textContent).toContain(
    "Earlier completed changes still stand",
  );
  expect(screen.queryByText("Voice and behavior")).toBeNull();
  fireEvent.click(screen.getByText("Dismiss"));
  const previousPolls = polls;
  await waitFor(() => expect(polls).toBeGreaterThan(previousPolls), {
    timeout: 3000,
  });
  expect(screen.queryByRole("alert")).toBeNull();
  failedTaskId = "second-failure";
  await waitFor(() => expect(screen.getByRole("alert")).toBeTruthy(), {
    timeout: 3000,
  });
  expect(screen.getByTestId("voice-control-state").textContent).toBe(
    "Connected",
  );
  // Visual status must not trigger speech or shut down an otherwise good call.
  expect(send).not.toHaveBeenCalled();
  expect(close).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("Stop test voice"));
  expect(screen.queryByRole("alert")).toBeNull();
  view.unmount();
  controls.remove();
}, 12000);

it("shows admission failures only for the active canvas and session without speaking", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({})),
  );
  const id = crypto.randomUUID();
  const send = vi.fn();
  const close = vi.fn();
  vi.mocked(connectLiveVoice).mockResolvedValue({
    id,
    expiresAt: new Date(Date.now() + 600_000).toISOString(),
    model: "gpt-live-1",
    send,
    mute: vi.fn(),
    close,
  });
  const controls = document.createElement("div");
  document.body.append(controls);
  const view = render(
    <LiveVoice
      canvasId="test"
      userId="test"
      controlTarget={controls}
      canSaveTranscript
      onSaveTranscript={vi.fn()}
    />,
  );
  const notice = {
    sessionId: id,
    id: "rejected-request",
    reason: "queue_full",
  };
  act(() => receiveVoiceTaskFailure("test", notice));
  expect(screen.queryByRole("alert")).toBeNull();
  fireEvent.click(screen.getByText("Start test voice"));
  fireEvent.click(await screen.findByText("Allow microphone and start"));
  await screen.findByText("Stop test voice");
  await waitFor(() =>
    expect(screen.getByTestId("voice-control-state").textContent).toBe(
      "Connected",
    ),
  );
  act(() => {
    receiveVoiceTaskFailure("other-canvas", notice);
    receiveVoiceTaskFailure("test", {
      ...notice,
      sessionId: crypto.randomUUID(),
    });
    receiveVoiceTaskFailure("test", {
      ...notice,
      id: "control:ending:internal",
    });
  });
  expect(screen.queryByRole("alert")).toBeNull();
  act(() => receiveVoiceTaskFailure("test", notice));
  expect(screen.getByRole("alert").textContent).toContain(
    "Earlier completed changes still stand",
  );
  expect(send).not.toHaveBeenCalled();
  expect(close).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("Stop test voice"));
  act(() => receiveVoiceTaskFailure("test", notice));
  expect(screen.queryByRole("alert")).toBeNull();
  view.unmount();
  controls.remove();
});

it("shows reconnecting during a short outage and keeps the same call available to end", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({})),
  );
  const close = vi.fn();
  vi.mocked(connectLiveVoice).mockImplementation(
    async (_canvas, _settings, _event, state) => {
      state("connecting");
      return {
        id: crypto.randomUUID(),
        expiresAt: new Date(Date.now() + 600_000).toISOString(),
        startedAt: new Date(Date.now() - 724_000).toISOString(),
        model: "gpt-live-1",
        send: vi.fn(),
        mute: vi.fn(),
        close,
      };
    },
  );
  const controls = document.createElement("div");
  document.body.append(controls);
  const view = render(
    <LiveVoice
      canvasId="test"
      userId="test"
      controlTarget={controls}
      canSaveTranscript
      onSaveTranscript={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByText("Start test voice"));
  fireEvent.click(await screen.findByText("Allow microphone and start"));
  await screen.findByText("Stop test voice");
  expect(
    Number(screen.getByTestId("voice-elapsed").textContent),
  ).toBeGreaterThanOrEqual(724);
  const state = vi.mocked(connectLiveVoice).mock.calls[0][3];
  act(() => state("disconnected"));
  expect(screen.getByTestId("voice-control-state").textContent).toBe(
    "Reconnecting",
  );
  expect(
    Number(screen.getByTestId("voice-elapsed").textContent),
  ).toBeGreaterThanOrEqual(724);
  expect(screen.getByText("Stop test voice")).toBeTruthy();
  act(() => state("connected"));
  expect(screen.getByTestId("voice-control-state").textContent).toBe(
    "Connected",
  );
  const record = JSON.parse(
    localStorage.getItem(
      "thinking-canvas:voice:test:test:records:v1:live:v2",
    ) ?? "[]",
  )[0];
  expect(record.connectionMs).toBeGreaterThanOrEqual(0);
  expect(record.reconnectMs).toHaveLength(1);
  expect(record.reconnectMs[0]).toBeGreaterThanOrEqual(0);
  expect(connectLiveVoice).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByText("Stop test voice"));
  expect(close).toHaveBeenCalledOnce();
  view.unmount();
  controls.remove();
});

it("recovers from denied microphone access and points to typed comments", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({})),
  );
  const close = vi.fn();
  vi.mocked(connectLiveVoice)
    .mockRejectedValueOnce(
      new DOMException("Permission denied", "NotAllowedError"),
    )
    .mockResolvedValueOnce({
      id: crypto.randomUUID(),
      expiresAt: new Date(Date.now() + 600_000).toISOString(),
      model: "gpt-live-1",
      send: vi.fn(),
      mute: vi.fn(),
      close,
    });
  const controls = document.createElement("div");
  document.body.append(controls);
  const view = render(
    <LiveVoice
      canvasId="test"
      userId="test"
      controlTarget={controls}
      canSaveTranscript
      onSaveTranscript={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByText("Start test voice"));
  fireEvent.click(await screen.findByText("Allow microphone and start"));
  await screen.findByText(/Microphone access was denied.*typed comments/);
  expect(screen.getByTestId("voice-control-state").textContent).toBe("Ended");
  fireEvent.click(screen.getByText("Start test voice"));
  await screen.findByText("Stop test voice");
  expect(connectLiveVoice).toHaveBeenCalledTimes(2);
  expect(screen.queryByText(/Microphone access was denied/)).toBeNull();
  fireEvent.click(screen.getByText("Stop test voice"));
  expect(close).toHaveBeenCalledOnce();
  view.unmount();
  controls.remove();
});

it("defaults to the latest session, exports only the selected session, and ignores an old transport closure", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({})),
  );
  vi.mocked(connectLiveVoice).mockImplementation(async () => ({
    id: crypto.randomUUID(),
    expiresAt: new Date(Date.now() + 600_000).toISOString(),
    model: "gpt-live-1",
    send: vi.fn(),
    mute: vi.fn(),
    close: vi.fn(),
  }));
  const save = vi.fn();
  const controls = document.createElement("div");
  document.body.append(controls);
  const view = render(
    <LiveVoice
      canvasId="test"
      userId="test"
      controlTarget={controls}
      canSaveTranscript
      onSaveTranscript={save}
    />,
  );
  const start = async (first = false) => {
    fireEvent.click(screen.getByText("Start test voice"));
    if (first)
      fireEvent.click(await screen.findByText("Allow microphone and start"));
    await screen.findByText("Stop test voice");
  };
  const emit = (call: number, text: string) =>
    act(() =>
      vi.mocked(connectLiveVoice).mock.calls[call][2]({
        type: "session.input_transcript.delta",
        event_id: "repeated",
        delta: text,
        start_ms: 0,
        end_ms: 100,
      }),
    );
  await start(true);
  emit(0, "First conversation only");
  fireEvent.click(screen.getByText("Stop test voice"));
  await start();
  emit(1, "Second conversation only");
  act(() => vi.mocked(connectLiveVoice).mock.calls[0][3]("closed"));
  expect(screen.getByText("Stop test voice")).toBeTruthy();
  expect(vi.mocked(connectLiveVoice).mock.calls[1][8]?.text).toContain(
    "First conversation only",
  );
  fireEvent.click(screen.getByText("Test settings"));
  fireEvent.click(screen.getByText("Save selected conversation"));
  fireEvent.click(
    screen.getByText("Save partial transcript as canvas document"),
  );
  await waitFor(() => expect(save).toHaveBeenCalledOnce());
  expect(save.mock.calls[0][0]).toContain("Second conversation only");
  expect(save.mock.calls[0][0]).not.toContain("First conversation only");
  const picker = screen.getByLabelText(
    "Transcript conversation",
  ) as HTMLSelectElement;
  fireEvent.change(picker, { target: { value: picker.options[1].value } });
  fireEvent.click(screen.getByText("Save selected conversation"));
  fireEvent.click(
    screen.getByText("Save partial transcript as canvas document"),
  );
  expect(save.mock.calls[1][0]).toContain("First conversation only");
  expect(save.mock.calls[1][0]).not.toContain("Second conversation only");
  act(() =>
    vi.mocked(connectLiveVoice).mock.calls[1][2]({
      type: "session.closed",
      reason: "close_requested",
      usage: { seconds: 30 },
    }),
  );
  await screen.findByText("Start test voice");
  expect(screen.queryByText("Stop test voice")).toBeNull();
  view.unmount();
  controls.remove();
});

it("remembers consent across canvases and remounts, but not across accounts or without a start click", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({})),
  );
  vi.mocked(connectLiveVoice).mockImplementation(async () => ({
    id: crypto.randomUUID(),
    expiresAt: new Date(Date.now() + 600_000).toISOString(),
    model: "gpt-live-1",
    send: vi.fn(),
    mute: vi.fn(),
    close: vi.fn(),
  }));
  const controls = document.createElement("div");
  document.body.append(controls);
  const mount = (canvasId: string, userId = "first-account") =>
    render(
      <LiveVoice
        canvasId={canvasId}
        userId={userId}
        controlTarget={controls}
        canSaveTranscript
        onSaveTranscript={vi.fn()}
      />,
    );
  let view = mount("first-canvas");
  fireEvent.click(screen.getByText("Start test voice"));
  fireEvent.click(await screen.findByText("Allow microphone and start"));
  await screen.findByText("Stop test voice");
  view.unmount();
  view = mount("second-canvas");
  await act(async () => {});
  expect(connectLiveVoice).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByText("Start test voice"));
  await screen.findByText("Stop test voice");
  expect(screen.queryByText("Allow microphone and start")).toBeNull();
  expect(connectLiveVoice).toHaveBeenCalledTimes(2);
  view.unmount();
  view = mount("second-canvas", "different-account");
  fireEvent.click(screen.getByText("Start test voice"));
  await screen.findByText("Allow microphone and start");
  expect(connectLiveVoice).toHaveBeenCalledTimes(2);
  view.unmount();
  controls.remove();
});

it("shares initial manual selection and updates it while voice is connected", async () => {
  const id = crypto.randomUUID(),
    pine = crypto.randomUUID(),
    lake = crypto.randomUUID();
  const request = vi.fn<
    (url: string, options?: RequestInit) => Promise<Response>
  >(async () => Response.json({}));
  vi.stubGlobal("fetch", request);
  vi.mocked(connectLiveVoice).mockResolvedValue({
    id,
    expiresAt: new Date(Date.now() + 600_000).toISOString(),
    model: "gpt-live-1",
    send: vi.fn(),
    mute: vi.fn(),
    close: vi.fn(),
  });
  const controls = document.createElement("div");
  document.body.append(controls);
  const props = {
    canvasId: "test",
    userId: "test",
    controlTarget: controls,
    canSaveTranscript: true,
    onSaveTranscript: vi.fn(),
  };
  const view = render(<LiveVoice {...props} selectedObjectIds={[pine]} />);
  fireEvent.click(screen.getByText("Start test voice"));
  fireEvent.click(await screen.findByText("Allow microphone and start"));
  await waitFor(() =>
    expect(screen.getByTestId("voice-control-state").textContent).toBe(
      "Connected",
    ),
  );
  expect(vi.mocked(connectLiveVoice).mock.calls[0][9]).toEqual([pine]);
  view.rerender(<LiveVoice {...props} selectedObjectIds={[lake]} />);
  await waitFor(() =>
    expect(
      request.mock.calls.some(
        ([, options]) =>
          options?.method === "PATCH" &&
          options.body === JSON.stringify({ id, selectedObjectIds: [lake] }),
      ),
    ).toBe(true),
  );
  view.rerender(<LiveVoice {...props} selectedObjectIds={[]} />);
  await waitFor(() =>
    expect(
      request.mock.calls.some(
        ([, options]) =>
          options?.method === "PATCH" &&
          options.body === JSON.stringify({ id, selectedObjectIds: [] }),
      ),
    ).toBe(true),
  );
  controls.remove();
});

it("flashes only for a validated native handoff, deduplicates it and clears on stop", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({})),
  );
  vi.mocked(connectLiveVoice).mockResolvedValue({
    id: crypto.randomUUID(),
    expiresAt: new Date(Date.now() + 600_000).toISOString(),
    model: "gpt-live-1",
    send: vi.fn(),
    mute: vi.fn(),
    close: vi.fn(),
  });
  const controls = document.createElement("div");
  document.body.append(controls);
  render(
    <LiveVoice
      canvasId="handoff-test"
      userId="test"
      controlTarget={controls}
      canSaveTranscript
      onSaveTranscript={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByText("Start test voice"));
  fireEvent.click(await screen.findByText("Allow microphone and start"));
  await waitFor(() =>
    expect(screen.getByTestId("voice-control-state").textContent).toBe(
      "Connected",
    ),
  );
  const receive = vi.mocked(connectLiveVoice).mock.calls[0][2];
  act(() => receive({ type: "session.delegation.created" }));
  expect(screen.queryByText(/Handed off/)).toBeNull();
  const handoff = {
    type: "session.delegation.created",
    offset_ms: 1000,
    delegation: { id: "native-one", type: "delegation", target: "client" },
  };
  act(() => receive(handoff));
  expect(screen.getByText("Handed off · 1")).toBeTruthy();
  act(() => receive(handoff));
  expect(screen.getByText("Handed off · 1")).toBeTruthy();
  act(() =>
    receive({
      ...handoff,
      delegation: {
        ...handoff.delegation,
        id: "native-two",
        target: "decisions",
      },
    }),
  );
  expect(screen.getByText("Handed off · 2")).toBeTruthy();
  fireEvent.click(screen.getByText("Stop test voice"));
  expect(screen.queryByText(/Handed off/)).toBeNull();
  controls.remove();
});

it("offers a saved timing record after mounting and clears it without starting voice", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({})),
  );
  sessionStorage.setItem(
    "thinking-canvas.voice-timing.v1",
    JSON.stringify({
      version: 1,
      canvasId: "restored-canvas",
      ownerId: "test",
      savedAtMs: Date.now(),
      localSessionId: crypto.randomUUID(),
      dropped: 0,
      events: [
        { phase: "handoff_arrival", elapsedMs: 100, providerOffsetMs: 50 },
      ],
    }),
  );
  const controls = document.createElement("div");
  document.body.append(controls);
  render(
    <LiveVoice
      canvasId="restored-canvas"
      userId="test"
      controlTarget={controls}
      canSaveTranscript
      onSaveTranscript={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByText("Test settings"));
  expect(screen.getByText(/This recording stopped at refresh/)).toBeTruthy();
  fireEvent.click(screen.getByText("View latest timing"));
  expect(
    (screen.getByLabelText("Latest timing record") as HTMLTextAreaElement)
      .value,
  ).toContain('"handoff_arrival"');
  fireEvent.click(screen.getByText("Clear timing"));
  expect(
    (screen.getByText("View latest timing") as HTMLButtonElement).disabled,
  ).toBe(true);
  expect(sessionStorage.getItem("thinking-canvas.voice-timing.v1")).toBeNull();
  expect(connectLiveVoice).not.toHaveBeenCalled();
  controls.remove();
});

it("resets only the three canvas prompts and saves through the scoped endpoint", async () => {
  const { DEFAULT_LIVE_SETTINGS: defaults } =
    await import("@/voice/live-protocol");
  const custom = {
    ...defaults,
    greeting: "Custom persona",
    instructions: "Custom instructions",
    goodbye: "Custom farewell",
    voice: "cedar",
    idleSeconds: 180,
  };
  const fetcher = vi.fn(async (_url: string, options?: RequestInit) =>
    options?.method === "PUT"
      ? new Response(null, { status: 204 })
      : Response.json({ settings: custom }),
  );
  vi.stubGlobal("fetch", fetcher);
  const controls = document.createElement("div");
  document.body.append(controls);
  render(
    <LiveVoice
      canvasId="00000000-0000-4000-8000-000000000001"
      userId="owner"
      controlTarget={controls}
      canSaveTranscript={false}
      onSaveTranscript={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByText("Test settings"));
  await waitFor(() =>
    expect(screen.getByLabelText("Greeting")).toHaveValue("Custom persona"),
  );
  fireEvent.click(screen.getByText("Reset prompts to default"));
  expect(screen.getByLabelText("Greeting")).toHaveValue(defaults.greeting);
  expect(screen.getByLabelText("Conversation instructions")).toHaveValue(
    defaults.instructions,
  );
  expect(screen.getByLabelText("Goodbye")).toHaveValue(defaults.goodbye);
  expect(screen.getByLabelText("AI voice")).toHaveValue("cedar");
  expect(screen.getByLabelText("Idle timeout (seconds)")).toHaveValue(180);
  await waitFor(() =>
    expect(fetcher.mock.calls.some((call) => call[1]?.method === "PUT")).toBe(
      true,
    ),
  );
  const saved = fetcher.mock.calls.find((call) => call[1]?.method === "PUT")!;
  expect(saved[0]).toBe(
    "/api/voice/settings?canvasId=00000000-0000-4000-8000-000000000001",
  );
  expect(JSON.parse(String(saved[1]!.body))).toEqual({
    ...custom,
    greeting: defaults.greeting,
    instructions: defaults.instructions,
    goodbye: defaults.goodbye,
  });
});

it("refreshes canonical view eligibility after source edits without advancing the frame revision", async () => {
  const writes: Array<{ canvasView: unknown; viewRevision: number }> = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, options?: RequestInit) => {
      if (options?.method === "PATCH") {
        const body = JSON.parse(String(options.body));
        if (body.canvasView) writes.push(body);
      }
      return Response.json({});
    }),
  );
  vi.mocked(connectLiveVoice).mockResolvedValue({
    id: crypto.randomUUID(),
    expiresAt: new Date(Date.now() + 600000).toISOString(),
    model: "gpt-live-1",
    send: vi.fn(),
    mute: vi.fn(),
    close: vi.fn(),
  });
  const controls = document.createElement("div");
  document.body.append(controls);
  const frame = { x: 0, y: 0, width: 500, height: 500, sceneId: null };
  const props = {
    canvasId: "test",
    userId: "test",
    controlTarget: controls,
    canSaveTranscript: false,
    onSaveTranscript: vi.fn(),
  };
  const ui = render(
    <LiveVoice {...props} canvasView={frame} canvasSequence={1} />,
  );
  fireEvent.click(screen.getByText("Start test voice"));
  fireEvent.click(await screen.findByText("Allow microphone and start"));
  await waitFor(() => expect(writes).toHaveLength(1));
  ui.rerender(<LiveVoice {...props} canvasView={frame} canvasSequence={2} />);
  await waitFor(() => expect(writes).toHaveLength(2));
  expect(writes[1].viewRevision).toBe(writes[0].viewRevision);
  ui.rerender(
    <LiveVoice
      {...props}
      canvasView={{ ...frame, x: 500 }}
      canvasSequence={2}
    />,
  );
  await waitFor(() => expect(writes).toHaveLength(3));
  expect(writes[2].viewRevision).toBeGreaterThan(writes[1].viewRevision);
  ui.unmount();
  controls.remove();
});
it("retains the access-loss explanation after the trusted provider closes voice", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({})),
  );
  const id = crypto.randomUUID();
  const close = vi.fn();
  vi.mocked(connectLiveVoice).mockResolvedValue({
    id,
    expiresAt: new Date(Date.now() + 600000).toISOString(),
    model: "gpt-live-1",
    send: vi.fn(),
    mute: vi.fn(),
    close,
  });
  const controls = document.createElement("div");
  document.body.append(controls);
  const ui = render(
    <LiveVoice
      canvasId="test"
      userId="owner"
      controlTarget={controls}
      canSaveTranscript={false}
      onSaveTranscript={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByText("Start test voice"));
  fireEvent.click(await screen.findByText("Allow microphone and start"));
  await waitFor(() =>
    expect(screen.getByTestId("voice-control-state")).toHaveTextContent(
      "Connected",
    ),
  );
  act(() =>
    receiveVoiceTaskFailure("test", {
      sessionId: id,
      id: "access:expired",
      reason: "access_lost",
    }),
  );
  expect(close).not.toHaveBeenCalled();
  act(() =>
    vi.mocked(connectLiveVoice).mock.calls[0][2]({
      type: "session.closed",
      event_id: "trusted-close",
      reason: "close_requested",
    }),
  );
  expect(close).toHaveBeenCalledOnce();
  expect(screen.getByTestId("voice-control-state")).toHaveTextContent("Ended");
  expect(screen.getByRole("alert")).toHaveTextContent("Canvas access was lost");
  ui.unmount();
  controls.remove();
});
it("shows the effective script voice separately from the unchanged saved default", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({})),
  );
  const id = crypto.randomUUID();
  vi.mocked(connectLiveVoice).mockResolvedValue({
    id,
    expiresAt: new Date(Date.now() + 600000).toISOString(),
    model: "gpt-live-1",
    voice: "cedar",
    voiceSource: "script",
    send: vi.fn(),
    mute: vi.fn(),
    close: vi.fn(),
  });
  const controls = document.createElement("div");
  document.body.append(controls);
  const ui = render(
    <LiveVoice
      canvasId="test"
      userId="owner"
      controlTarget={controls}
      canSaveTranscript={false}
      onSaveTranscript={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByText("Start test voice"));
  fireEvent.click(await screen.findByText("Allow microphone and start"));
  await waitFor(() =>
    expect(screen.getByTestId("voice-control-state")).toHaveTextContent(
      "Connected",
    ),
  );
  fireEvent.click(screen.getByText("Test settings"));
  expect(
    screen.getByText("Session voice: cedar (Agent Script override)"),
  ).toBeInTheDocument();
  expect(screen.getByLabelText("AI voice")).toHaveValue("marin");
  ui.unmount();
  controls.remove();
});

it("does not report access loss when view sync races a session that already ended", async () => {
  const close = vi.fn();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, options?: RequestInit) => {
      if (options?.method === "PATCH")
        return Response.json({ error: "voice_session_ended" }, { status: 410 });
      return Response.json({});
    }),
  );
  vi.mocked(connectLiveVoice).mockResolvedValue({
    id: crypto.randomUUID(),
    expiresAt: new Date(Date.now() + 600000).toISOString(),
    model: "gpt-live-1",
    send: vi.fn(),
    mute: vi.fn(),
    close,
  });
  const controls = document.createElement("div");
  document.body.append(controls);
  const ui = render(
    <LiveVoice
      canvasId="test"
      userId="test"
      controlTarget={controls}
      canSaveTranscript={false}
      onSaveTranscript={vi.fn()}
      canvasView={{ x: 0, y: 0, width: 500, height: 500, sceneId: null }}
    />,
  );
  fireEvent.click(screen.getByText("Start test voice"));
  fireEvent.click(await screen.findByText("Allow microphone and start"));
  await waitFor(() =>
    expect(screen.getByTestId("voice-control-state")).toHaveTextContent(
      "Ended",
    ),
  );
  expect(screen.queryByText(/Canvas access was lost/)).toBeNull();
  expect(close).toHaveBeenCalledOnce();
  ui.unmount();
  controls.remove();
});

it("keeps a custom session voice label when the provider reports a voice object", async () => {
  const customId = "e1000000-0000-4000-8000-000000000001";
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({})),
  );
  vi.mocked(connectLiveVoice).mockResolvedValue({
    id: crypto.randomUUID(),
    expiresAt: new Date(Date.now() + 600000).toISOString(),
    model: "gpt-live-1",
    voice: `custom:${customId}`,
    voiceLabel: "Calm Coach",
    voiceSource: "script",
    send: vi.fn(),
    mute: vi.fn(),
    close: vi.fn(),
  });
  const controls = document.createElement("div");
  document.body.append(controls);
  const ui = render(
    <LiveVoice
      canvasId="test"
      userId="test"
      controlTarget={controls}
      canSaveTranscript={false}
      onSaveTranscript={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByText("Start test voice"));
  fireEvent.click(await screen.findByText("Allow microphone and start"));
  await waitFor(() =>
    expect(screen.getByTestId("voice-control-state")).toHaveTextContent(
      "Connected",
    ),
  );
  act(() => {
    vi.mocked(connectLiveVoice).mock.calls[0][2]({
      type: "session.started",
      session: {
        model: "gpt-live-1",
        audio: { output: { voice: { id: "voice_provider_owned" } } },
      },
    });
  });
  fireEvent.click(screen.getByText("Test settings"));
  expect(screen.getByText(/Session voice:/)).toHaveTextContent("Calm Coach");
  ui.unmount();
  controls.remove();
});

it("saves and clears the optional per-canvas conversation timeout without starting voice", async () => {
  const { DEFAULT_LIVE_SETTINGS: defaults } =
    await import("@/voice/live-protocol");
  const fetcher = vi.fn(async (_url: string, options?: RequestInit) =>
    options?.method === "PUT"
      ? new Response(null, { status: 204 })
      : Response.json({ settings: defaults }),
  );
  vi.stubGlobal("fetch", fetcher);
  const controls = document.createElement("div");
  document.body.append(controls);
  render(
    <LiveVoice
      canvasId="00000000-0000-4000-8000-000000000001"
      userId="timeout-owner"
      controlTarget={controls}
      canSaveTranscript={false}
      onSaveTranscript={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByText("Test settings"));
  await waitFor(() =>
    expect(screen.getByLabelText("Conversation timeout (minutes)")).toHaveValue(
      null,
    ),
  );
  fireEvent.change(screen.getByLabelText("Conversation timeout (minutes)"), {
    target: { value: "10" },
  });
  await waitFor(() =>
    expect(
      fetcher.mock.calls.some(
        (c) =>
          c[1]?.method === "PUT" &&
          JSON.parse(String(c[1].body)).conversationTimeoutMinutes === 10,
      ),
    ).toBe(true),
  );
  fireEvent.change(screen.getByLabelText("Conversation timeout (minutes)"), {
    target: { value: "" },
  });
  await waitFor(() =>
    expect(
      fetcher.mock.calls.some(
        (c) =>
          c[1]?.method === "PUT" &&
          JSON.parse(String(c[1].body)).conversationTimeoutMinutes === null,
      ),
    ).toBe(true),
  );
  expect(connectLiveVoice).not.toHaveBeenCalled();
  controls.remove();
});

it.each(["ready", "failure", "cancel"])(
  "stops the opt-in connection tone on %s without waiting for speech",
  async (outcome) => {
    const { ConnectionRingback } = await import("@/voice/connection-ringback");
    const { DEFAULT_LIVE_SETTINGS: defaults } =
      await import("@/voice/live-protocol");
    const startTone = vi
      .spyOn(ConnectionRingback.prototype, "start")
      .mockImplementation(() => {});
    const stopTone = vi
      .spyOn(ConnectionRingback.prototype, "stop")
      .mockImplementation(() => {});
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json({ settings: { ...defaults, connectionTone: true } }),
      ),
    );
    localStorage.setItem("thinking-canvas:voice-consent:v1:owner", "accepted");
    let resolve!: (v: Awaited<ReturnType<typeof connectLiveVoice>>) => void;
    let reject!: (e: Error) => void;
    let event!: (e: { type: string }) => void;
    vi.mocked(connectLiveVoice).mockImplementation(
      (_canvas, _settings, onEvent) => {
        event = onEvent;
        return new Promise((r, j) => {
          resolve = r;
          reject = j;
        });
      },
    );
    const controls = document.createElement("div");
    document.body.append(controls);
    const view = render(
      <LiveVoice
        canvasId="test"
        userId="owner"
        controlTarget={controls}
        canSaveTranscript={false}
        onSaveTranscript={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByText("Test settings"));
    await waitFor(() =>
      expect(
        screen.getByLabelText("Play a gentle tone while connecting"),
      ).toBeChecked(),
    );
    fireEvent.click(screen.getByText("Start test voice"));
    await waitFor(() => expect(connectLiveVoice).toHaveBeenCalledOnce());
    expect(startTone).toHaveBeenCalled();
    stopTone.mockClear();
    if (outcome === "ready") act(() => event({ type: "playback.started" }));
    if (outcome === "failure") await act(async () => reject(Error("failed")));
    if (outcome === "cancel") {
      fireEvent.click(screen.getByText("Start test voice"));
      await act(async () => reject(Error("cancelled")));
    }
    expect(stopTone).toHaveBeenCalled();
    if (outcome === "ready")
      await act(async () =>
        resolve({
          id: crypto.randomUUID(),
          expiresAt: new Date(Date.now() + 600000).toISOString(),
          model: "gpt-live-1",
          send: vi.fn(),
          mute: vi.fn(),
          close: vi.fn(),
        }),
      );
    view.unmount();
    controls.remove();
    startTone.mockRestore();
    stopTone.mockRestore();
  },
);

it("keeps connection tone off by default and saves its toggle with existing settings", async () => {
  const { DEFAULT_LIVE_SETTINGS: defaults } =
    await import("@/voice/live-protocol");
  const fetcher = vi.fn(async (_url: string, options?: RequestInit) =>
    options?.method === "PUT"
      ? new Response(null, { status: 204 })
      : Response.json({ settings: defaults }),
  );
  vi.stubGlobal("fetch", fetcher);
  const controls = document.createElement("div");
  document.body.append(controls);
  render(
    <LiveVoice
      canvasId="test"
      userId="owner"
      controlTarget={controls}
      canSaveTranscript={false}
      onSaveTranscript={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByText("Test settings"));
  const toggle = await screen.findByLabelText(
    "Play a gentle tone while connecting",
  );
  await waitFor(() => expect(toggle).toBeEnabled());
  expect(toggle).not.toBeChecked();
  fireEvent.click(toggle);
  await waitFor(() =>
    expect(
      fetcher.mock.calls.some(
        ([, options]) =>
          options?.method === "PUT" &&
          JSON.parse(String(options.body)).connectionTone === true,
      ),
    ).toBe(true),
  );
  expect(connectLiveVoice).not.toHaveBeenCalled();
  controls.remove();
});
it("cancels an early connection-tone preflight without starting a late call", async () => {
  const { ConnectionRingback } = await import("@/voice/connection-ringback");
  const { DEFAULT_LIVE_SETTINGS: defaults } =
    await import("@/voice/live-protocol");
  const startTone = vi
    .spyOn(ConnectionRingback.prototype, "start")
    .mockImplementation(() => {});
  const stopTone = vi
    .spyOn(ConnectionRingback.prototype, "stop")
    .mockImplementation(() => {});
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      Response.json({ settings: { ...defaults, connectionTone: true } }),
    ),
  );
  localStorage.setItem("thinking-canvas:voice-consent:v1:owner", "accepted");
  const controls = document.createElement("div");
  document.body.append(controls);
  const view = render(
    <LiveVoice
      canvasId="test"
      userId="owner"
      controlTarget={controls}
      canSaveTranscript={false}
      onSaveTranscript={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByText("Test settings"));
  await waitFor(() =>
    expect(
      screen.getByLabelText("Play a gentle tone while connecting"),
    ).toBeChecked(),
  );
  fireEvent.click(screen.getByText("Start test voice"));
  fireEvent.click(screen.getByText("Start test voice"));
  await act(async () => {});
  expect(startTone).toHaveBeenCalled();
  expect(stopTone).toHaveBeenCalled();
  expect(connectLiveVoice).not.toHaveBeenCalled();
  view.unmount();
  controls.remove();
  startTone.mockRestore();
  stopTone.mockRestore();
});
