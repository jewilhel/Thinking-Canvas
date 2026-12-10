"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { z } from "zod";
import {
  previewAccessNeedsRenewal,
  safePreviewAccessTarget,
} from "./preview-access";

const schema = z.object({
  enabled: z.boolean(),
  viewOriginCheck: z.boolean().optional(),
  viewOriginVerified: z.boolean().optional(),
  needsPreviewAccess: z.boolean().optional(),
  reason: z.string().optional(),
  spentCents: z.number().optional(),
  reservedCents: z.number().optional(),
  renewable: z.boolean().optional(),
  decisionsMode: z.enum(["native", "server"]).optional(),
  usagePolicy: z.enum(["capped", "owner_managed"]).optional(),
  build: z.string().optional(),
  previewAccessUrl: z.string().max(1500).optional(),
});
type Availability = z.infer<typeof schema>;
const unavailable = {
  enabled: false,
  reason:
    "Voice is temporarily unavailable. We'll keep checking automatically; you can also try the voice button again.",
};

export async function readVoiceAvailability(
  canvasId: string,
  signal: AbortSignal,
): Promise<Availability> {
  // Only this read-only preflight is retried, never paid session creation.
  for (let attempt = 0; attempt < 2 && !signal.aborted; attempt++) {
    try {
      const response = await fetch(`/api/canvases/${canvasId}/voice`, {
        cache: "no-store",
        redirect: "manual",
        signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
      });
      if (
        response.type === "opaqueredirect" ||
        (response.status >= 300 && response.status < 400)
      )
        return {
          enabled: false,
          needsPreviewAccess: true,
          reason:
            "Preview access expired. Press the voice button to renew it without reloading this canvas.",
        };
      const applicationJson = response.headers
        .get("content-type")
        ?.includes("application/json");
      if (!applicationJson && [401, 403].includes(response.status))
        return {
          enabled: false,
          needsPreviewAccess: true,
          reason:
            "Preview sign-in is required. Press the voice button to renew access without reloading this canvas.",
        };
      if (applicationJson && response.status === 401)
        return { enabled: false, reason: "Please sign in again to use voice." };
      if (applicationJson && response.status === 403)
        return {
          enabled: false,
          reason: "Voice requires editor access and canvas AI enabled.",
        };
      if (response.ok) {
        const current = schema.parse(await response.json());
        if (current.enabled && previewAccessNeedsRenewal(response.headers))
          return {
            ...current,
            enabled: false,
            needsPreviewAccess: true,
            reason:
              "Preview access will expire during a voice session. Press the voice button to renew access before starting; your canvas and captions stay open.",
          };
        if (current.enabled && current.viewOriginCheck) {
          const control = await fetch(`/api/canvases/${canvasId}/voice`, {
            method: "OPTIONS",
            cache: "no-store",
            redirect: "manual",
            signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
          });
          if (control.status !== 204) {
            return {
              ...current,
              enabled: false,
              reason:
                "The canvas connection check did not pass. Voice has not started. Please try again shortly.",
            };
          }
          return { ...current, viewOriginVerified: true };
        }
        return current;
      }
    } catch {
      // Network failures, gateway HTML and timeouts get one bounded retry.
    }
  }
  return unavailable;
}

export function useVoiceAvailability(canvasId: string) {
  const [availability, setAvailability] = useState<Availability>({
    enabled: false,
    reason: "Checking voice availability…",
  });
  const [accessError, setAccessError] = useState("");
  const renewal = useRef<Window | null>(null);
  const pending = useRef<{
    controller: AbortController;
    promise: Promise<Availability>;
  } | null>(null);
  const check = useCallback(() => {
    if (pending.current) return pending.current.promise;
    const controller = new AbortController();
    const promise = readVoiceAvailability(canvasId, controller.signal)
      .then((next) => {
        if (!controller.signal.aborted) {
          setAvailability(next);
          if (next.enabled) setAccessError("");
        }
        return next;
      })
      .finally(() => {
        if (pending.current?.controller === controller) pending.current = null;
      });
    pending.current = { controller, promise };
    return promise;
  }, [canvasId]);
  const renewPreviewAccess = useCallback(async (): Promise<Availability> => {
    // Open synchronously from the participant's click; background checks never open windows.
    const popup = window.open(
      safePreviewAccessTarget(
        availability.previewAccessUrl,
        window.location.hostname,
      ),
      "thinking-canvas-preview-access",
      "popup,width=560,height=640",
    );
    if (!popup)
      return {
        enabled: false,
        needsPreviewAccess: true,
        reason:
          "Allow the preview sign-in window, then press the voice button again. Your canvas has not been reloaded.",
      };
    renewal.current = popup;
    setAccessError(
      "Renewing preview access… Your canvas and unsaved captions stay open.",
    );
    const deadline = Date.now() + 60_000;
    while (renewal.current === popup && Date.now() < deadline) {
      const next = await check();
      if (next.enabled) {
        popup.close();
        renewal.current = null;
        return next;
      }
      if (popup.closed) break;
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
    renewal.current = null;
    return {
      enabled: false,
      needsPreviewAccess: true,
      reason:
        "Complete sign-in in the preview access window, then press the voice button again. Your canvas has not been reloaded.",
    };
  }, [check, availability.previewAccessUrl]);
  useEffect(() => {
    const refresh = () => {
      void check();
    };
    refresh();
    const timer = setInterval(refresh, 15000);
    window.addEventListener("online", refresh);
    window.addEventListener("focus", refresh);
    return () => {
      clearInterval(timer);
      window.removeEventListener("online", refresh);
      window.removeEventListener("focus", refresh);
      renewal.current?.close();
      renewal.current = null;
      pending.current?.controller.abort();
      pending.current = null;
    };
  }, [check, availability.previewAccessUrl]);
  return {
    availability,
    check,
    renewPreviewAccess,
    accessError,
    setAccessError,
  };
}
