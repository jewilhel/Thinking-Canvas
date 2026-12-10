import { expect, it } from "vitest";
import {
  previewAccessNeedsRenewal,
  previewAccessRenewalUrl,
  safePreviewAccessTarget,
} from "./preview-access";
it("requests renewal with eleven minutes of perimeter access remaining", () => {
  for (const remaining of ["0", "27", "659"])
    expect(
      previewAccessNeedsRenewal(
        new Headers({ "Netlify-Site-Protection-Expires-In": remaining }),
      ),
    ).toBe(true);
  for (const remaining of ["660", "3600", "nonsense", ""])
    expect(
      previewAccessNeedsRenewal(
        new Headers({ "Netlify-Site-Protection-Expires-In": remaining }),
      ),
    ).toBe(false);
  expect(previewAccessNeedsRenewal(new Headers())).toBe(false);
});
it("renews the same protected preview through Netlify without changing visibility or accepting arbitrary redirect destinations", () => {
  const hostname = "test--thinking-canvas.netlify.app";
  const value = previewAccessRenewalUrl(
    `https://${hostname}/api/canvases/a/voice`,
    "f9d33c05-2c29-4b38-8b39-d7e1c39bee72",
  )!;
  expect(new URL(value).origin).toBe("https://app.netlify.com");
  expect(new URL(value).searchParams.get("requested_path")).toBe(
    "/voice-access",
  );
  expect(safePreviewAccessTarget(value, hostname)).toBe(value);
  expect(safePreviewAccessTarget(value, "other.netlify.app")).toBe(
    "/voice-access",
  );
  expect(safePreviewAccessTarget("https://untrusted.example", hostname)).toBe(
    "/voice-access",
  );
  expect(
    previewAccessRenewalUrl(
      "https://app.example",
      "f9d33c05-2c29-4b38-8b39-d7e1c39bee72",
    ),
  ).toBeUndefined();
});
