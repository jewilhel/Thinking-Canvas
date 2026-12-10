import {
  act,
  fireEvent,
  render,
  screen,
  cleanup,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { VoiceControlButton } from "./voice-control-button";
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});
function setup(active = false) {
  const onAction = vi.fn(),
    onSettings = vi.fn();
  render(
    <VoiceControlButton
      active={active}
      connecting={false}
      muted={false}
      status={active ? "Connected" : "Ended"}
      settingsOpen={false}
      onAction={onAction}
      onSettings={onSettings}
    />,
  );
  return { button: screen.getByRole("button"), onAction, onSettings };
}
describe("single voice control", () => {
  it("opens settings without starting or ending a session for either modifier", () => {
    const { button, onAction, onSettings } = setup(true);
    fireEvent.click(button, { metaKey: true });
    fireEvent.click(button, { ctrlKey: true });
    fireEvent.contextMenu(button);
    fireEvent.keyDown(button, { key: "F10", shiftKey: true });
    expect(onSettings).toHaveBeenCalledTimes(4);
    expect(onAction).not.toHaveBeenCalled();
  });
  it("uses the same button for an ordinary session action", () => {
    const { button, onAction, onSettings } = setup(true);
    expect(button.getAttribute("aria-label")).toBe("End AI voice");
    expect(button.getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("status").textContent).toBe(
      "Voice ready. You can start talking.",
    );
    fireEvent.click(button);
    expect(onAction).toHaveBeenCalledTimes(1);
    expect(onSettings).not.toHaveBeenCalled();
  });
  it("signals reconnection without making the user start another call", () => {
    const onAction = vi.fn();
    render(
      <VoiceControlButton
        active
        connecting={false}
        reconnecting
        muted={false}
        status="Reconnecting"
        settingsOpen={false}
        onAction={onAction}
        onSettings={vi.fn()}
      />,
    );
    const button = screen.getByRole("button", { name: "End AI voice" });
    expect(button.getAttribute("data-voice-state")).toBe("reconnecting");
    expect(button.getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("status").textContent).toBe(
      "Voice reconnecting. Please wait.",
    );
    fireEvent.click(button);
    expect(onAction).toHaveBeenCalledOnce();
  });
  it("suppresses the click following a touch long press", () => {
    vi.useFakeTimers();
    const { button, onAction, onSettings } = setup();
    const down = new Event("pointerdown", { bubbles: true });
    Object.assign(down, { pointerType: "touch", clientX: 10, clientY: 10 });
    fireEvent(button, down);
    act(() => vi.advanceTimersByTime(550));
    fireEvent.pointerUp(button);
    fireEvent.click(button);
    expect(onSettings).toHaveBeenCalledTimes(1);
    expect(onAction).not.toHaveBeenCalled();
    fireEvent.click(button);
    expect(onAction).toHaveBeenCalledTimes(1);
  });
});

it("shows a compact clock during active and reconnecting sessions without live ticking announcements", () => {
  const props = {
    active: true,
    connecting: false,
    muted: true,
    status: "Connected",
    settingsOpen: false,
    onAction: vi.fn(),
    onSettings: vi.fn(),
  };
  const { rerender, container } = render(
    <VoiceControlButton {...props} elapsedSeconds={724} />,
  );
  expect(
    screen.getByRole("button", { name: "End AI voice" }).textContent,
  ).toContain("12:04");
  expect(screen.getByRole("status").textContent).not.toContain("12:04");
  rerender(
    <VoiceControlButton {...props} reconnecting elapsedSeconds={6000} />,
  );
  expect(container.querySelector("[data-voice-elapsed]")?.textContent).toBe(
    "100:00",
  );
  rerender(
    <VoiceControlButton {...props} active={false} elapsedSeconds={6000} />,
  );
  expect(container.querySelector("[data-voice-elapsed]")).toBeNull();
});
