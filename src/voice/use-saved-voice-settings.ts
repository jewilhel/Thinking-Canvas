"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  DEFAULT_LIVE_SETTINGS,
  liveSettingsSchema,
  type LiveSettings,
} from "./live-protocol";
export function useSavedVoiceSettings(userId: string, canvasId?: string) {
  const key = `voice-settings:${userId}:live:v1${canvasId ? `:${canvasId}` : ""}`;
  const endpoint = `/api/voice/settings${canvasId ? `?canvasId=${encodeURIComponent(canvasId)}` : ""}`;
  const [draft, setDraft] = useState<LiveSettings>({
    ...DEFAULT_LIVE_SETTINGS,
  });
  const [defaultVoice, setDefaultVoice] = useState<LiveSettings["voice"]>(
    DEFAULT_LIVE_SETTINGS.voice,
  );
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const ready = loadedKey === key;
  const [notice, setNotice] = useState("Loading saved settings…");
  const [retry, setRetry] = useState(0);
  const [revision, setRevision] = useState(0);
  const current = useRef(0);
  const queue = useRef(Promise.resolve());
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const response = await fetch(endpoint, {
          cache: "no-store",
        });
        if (!response.ok) throw new Error();
        const body = await response.json();
        let cached;
        try {
          cached = JSON.parse(localStorage.getItem(key) ?? "null");
        } catch {}
        const dirty =
          cached?.dirty &&
          liveSettingsSchema.safeParse(cached.settings).success;
        const value = liveSettingsSchema.parse(
          dirty ? cached.settings : (body.settings ?? DEFAULT_LIVE_SETTINGS),
        );
        if (cancelled) return;
        setDraft(value);
        setDefaultVoice(
          liveSettingsSchema.shape.voice.parse(
            body.defaultVoice ?? DEFAULT_LIVE_SETTINGS.voice,
          ),
        );
        setLoadedKey(key);
        setNotice(
          dirty
            ? "Saving…"
            : canvasId
              ? "Prompts saved for this canvas"
              : "Saved to your account",
        );
        setRevision(dirty ? ++current.current : 0);
      } catch {
        if (!cancelled)
          setNotice("Could not load saved settings. Retry before editing.");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [key, retry, endpoint, canvasId]);
  const update = useCallback(
    (value: LiveSettings) => {
      if (!ready) return;
      setDraft(value);
      setNotice(
        liveSettingsSchema.safeParse(value).success
          ? "Saving…"
          : "Check the settings values before saving.",
      );
      try {
        localStorage.setItem(
          key,
          JSON.stringify({ settings: value, dirty: true }),
        );
      } catch {}
      setRevision(++current.current);
    },
    [ready, key],
  );
  useEffect(() => {
    if (!ready || !revision) return;
    const parsed = liveSettingsSchema.safeParse(draft);
    if (!parsed.success) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      queue.current = queue.current.then(async () => {
        if (cancelled || revision !== current.current) return;
        try {
          const response = await fetch(endpoint, {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(parsed.data),
            keepalive: true,
          });
          if (!response.ok) throw new Error();
          if (cancelled || revision !== current.current) return;
          try {
            localStorage.setItem(
              key,
              JSON.stringify({ settings: parsed.data, dirty: false }),
            );
          } catch {}
          setNotice(
            canvasId
              ? "Prompts saved for this canvas"
              : "Saved to your account",
          );
        } catch {
          if (!cancelled && revision === current.current)
            setNotice(
              "Settings could not be saved. Retry to keep them across sessions.",
            );
        }
      });
    }, 400);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [draft, ready, revision, key, endpoint, canvasId]);
  return {
    draft,
    defaultVoice,
    setDraft: update,
    ready,
    notice,
    retry: () =>
      ready ? setRevision(++current.current) : setRetry((n) => n + 1),
  };
}
