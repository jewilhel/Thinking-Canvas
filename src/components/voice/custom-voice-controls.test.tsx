import { afterEach, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { CustomVoiceControls } from "./custom-voice-controls";
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
it("shows the additional voices and makes no automatic creation or paid preview call", async () => {
  const fetch = vi
    .fn()
    .mockResolvedValue(Response.json({ available: true, voices: [] }));
  vi.stubGlobal("fetch", fetch);
  const change = vi.fn();
  render(
    <CustomVoiceControls
      value="marin"
      defaultVoice="cedar"
      onChange={change}
    />,
  );
  await screen.findByText("Create a custom voice");
  expect(screen.getByRole("option", { name: "Noeul — Korean" })).toHaveValue(
    "noeul",
  );
  fireEvent.change(screen.getByLabelText("AI voice"), {
    target: { value: "nuri" },
  });
  expect(change).toHaveBeenCalledWith("nuri");
  fireEvent.click(screen.getByText("Reset voice"));
  expect(change).toHaveBeenCalledWith("cedar");
  expect(fetch).toHaveBeenCalledOnce();
  expect(fetch.mock.calls[0][1]).not.toHaveProperty("method", "POST");
});
it("creates only on the explicit button and selects the saved voice for next startup", async () => {
  const id = "e1000000-0000-4000-8000-000000000001",
    voice = {
      id,
      name: "Calm Coach",
      description: "A calm adult voice with clear speech.",
      status: "ready",
    };
  const fetch = vi.fn(async (_url: string, options?: RequestInit) =>
    options?.method === "POST"
      ? Response.json({ voice }, { status: 201 })
      : Response.json({ available: true, voices: [] }),
  );
  vi.stubGlobal("fetch", fetch);
  const change = vi.fn();
  render(
    <CustomVoiceControls
      value="marin"
      defaultVoice="marin"
      onChange={change}
    />,
  );
  fireEvent.click(await screen.findByText("Create a custom voice"));
  fireEvent.change(screen.getByLabelText("Voice name"), {
    target: { value: voice.name },
  });
  fireEvent.change(screen.getByLabelText("Voice description"), {
    target: { value: voice.description },
  });
  expect(
    fetch.mock.calls.filter((call) => call[1]?.method === "POST"),
  ).toHaveLength(0);
  fireEvent.click(screen.getByRole("button", { name: "Create voice" }));
  await waitFor(() => expect(change).toHaveBeenCalledWith(`custom:${id}`));
  expect(
    fetch.mock.calls.filter((call) => call[1]?.method === "POST"),
  ).toHaveLength(1);
});
