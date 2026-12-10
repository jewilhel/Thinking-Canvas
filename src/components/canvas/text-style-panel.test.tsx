import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { TextStylePanel } from "./text-style-panel";
afterEach(cleanup);
it("shows icon-only vertical choices with centered default and emits each saved alignment", () => {
  const onApply = vi.fn();
  render(
    <TextStylePanel
      allowLists={false}
      allowLink={false}
      onApply={onApply}
      onOpenLink={vi.fn()}
    />,
  );
  const center = screen.getByRole("button", { name: "Align vertical center" });
  expect(center).toHaveAttribute("aria-pressed", "true");
  expect(center.textContent).toBe("");
  fireEvent.click(screen.getByRole("button", { name: "Align top" }));
  fireEvent.click(center);
  fireEvent.click(screen.getByRole("button", { name: "Align bottom" }));
  expect(onApply.mock.calls).toEqual([
    [{ verticalAlign: "top" }],
    [{ verticalAlign: "middle" }],
    [{ verticalAlign: "bottom" }],
  ]);
});
it("shows mixed vertical selections without incorrectly marking center", () => {
  render(
    <TextStylePanel
      verticalAlign={null}
      allowLists={false}
      allowLink={false}
      onApply={vi.fn()}
      onOpenLink={vi.fn()}
    />,
  );
  for (const label of ["Align top", "Align vertical center", "Align bottom"]) {
    expect(screen.getByRole("button", { name: label })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
  }
});
