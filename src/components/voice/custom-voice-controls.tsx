"use client";
import { useEffect, useState, useCallback, useRef } from "react";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { liveVoiceLabels, liveVoiceNameSchema } from "@/voice/voice-names";
import {
  createCustomVoiceSchema,
  customVoiceSchema,
  type CustomVoice,
  type VoiceSelection,
} from "@/voice/custom-voices";
export function CustomVoiceControls({
  value,
  defaultVoice,
  onChange,
  disabled = false,
}: {
  value: VoiceSelection;
  defaultVoice: VoiceSelection;
  onChange: (value: VoiceSelection) => void;
  disabled?: boolean;
}) {
  const [voices, setVoices] = useState<CustomVoice[]>([]);
  const [available, setAvailable] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const requestId = useRef<string | null>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const load = useCallback(async (signal?: AbortSignal) => {
    if (signal?.aborted || !mounted.current) return;
    try {
      const response = await fetch("/api/voice/voices", {
        cache: "no-store",
        signal,
      });
      if (!response.ok) throw new Error();
      const body = z
        .object({ available: z.boolean(), voices: z.array(customVoiceSchema) })
        .parse(await response.json());
      if (signal?.aborted || !mounted.current) return;
      setVoices(body.voices);
      setAvailable(body.available);
    } catch {
      if (!signal?.aborted)
        setNotice(
          "Saved voices could not be loaded. Built-in voices are still available.",
        );
    }
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    void Promise.resolve().then(() => load(controller.signal));
    return () => controller.abort();
  }, [load]);
  const ready = voices.filter((v) => v.status === "ready");
  const create = async () => {
    const candidate = {
      requestId: requestId.current ?? crypto.randomUUID(),
      name,
      description,
    };
    const parsed = createCustomVoiceSchema.safeParse(candidate);
    if (!parsed.success) {
      setNotice(
        "Choose a unique name of 2–60 letters, numbers, spaces or hyphens, and describe the voice in 10–2,000 characters.",
      );
      return;
    }
    requestId.current = parsed.data.requestId;
    setBusy(true);
    setNotice("Creating your voice…");
    try {
      const response = await fetch("/api/voice/voices", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(parsed.data),
      });
      const body = await response.json();
      if (!mounted.current) return;
      if (!response.ok || response.status === 202) {
        setUncertain(Boolean(body.uncertain) || response.status === 202);
        setNotice(
          typeof body.error === "string"
            ? body.error
            : "This request is still pending. Refresh your library before trying again.",
        );
        await load();
        return;
      }
      const voice = customVoiceSchema.parse(body.voice);
      if (voice.status !== "ready") throw new Error();
      await load();
      if (!mounted.current) return;
      onChange(`custom:${voice.id}`);
      setNotice(
        `Created ${voice.name}. It will be used for the next session on this canvas.`,
      );
      setName("");
      setDescription("");
      requestId.current = null;
    } catch {
      if (!mounted.current) return;
      setUncertain(true);
      setNotice(
        "Voice creation was interrupted. Refresh your library to check its status; it will not be retried automatically.",
      );
    } finally {
      if (mounted.current) setBusy(false);
    }
  };
  return (
    <div className="space-y-3">
      <label className="block">
        AI voice
        <select
          aria-label="AI voice"
          className="mt-1 block w-full rounded border p-2"
          value={value}
          disabled={disabled || busy}
          onChange={(event) => onChange(event.target.value)}
        >
          {liveVoiceNameSchema.options.map((voice) => (
            <option key={voice} value={voice}>
              {liveVoiceLabels[voice]}
            </option>
          ))}
          {ready.map((voice) => (
            <option key={voice.id} value={`custom:${voice.id}`}>
              {voice.name} — saved voice
            </option>
          ))}
          {value.startsWith("custom:") &&
            !ready.some((v) => `custom:${v.id}` === value) && (
              <option value={value}>Saved voice unavailable</option>
            )}
        </select>
      </label>
      <p className="text-muted-foreground text-xs">
        This voice is saved for this canvas. A fully visible Agent Script can
        override it for a new session with <code>Voice: Calm Coach</code>, using
        a built-in or your saved voice name. Changing scenes keeps the current
        session voice.
      </p>
      <Button
        type="button"
        variant="outline"
        disabled={disabled || busy}
        onClick={() => onChange(defaultVoice)}
      >
        Reset voice
      </Button>
      {available && (
        <details className="rounded border p-3">
          <summary>Create a custom voice</summary>
          <div className="mt-3 space-y-3">
            <label className="block">
              Voice name
              <input
                aria-label="Voice name"
                maxLength={60}
                value={name}
                disabled={busy}
                className="mt-1 block w-full rounded border p-2"
                onChange={(e) => {
                  setName(e.target.value);
                  requestId.current = null;
                  setUncertain(false);
                }}
              />
            </label>
            <label className="block">
              Voice description
              <textarea
                aria-label="Voice description"
                maxLength={2000}
                rows={4}
                value={description}
                disabled={busy}
                className="mt-1 block w-full rounded border p-2"
                onChange={(e) => {
                  setDescription(e.target.value);
                  requestId.current = null;
                  setUncertain(false);
                }}
              />
            </label>
            <p className="text-muted-foreground text-xs">
              Describe adult voice qualities such as accent, pitch and pace.
              OpenAI saves this description and voice. Creation is free;
              listening uses normal voice-session billing.
            </p>
            <Button
              type="button"
              disabled={disabled || busy || uncertain}
              onClick={() => void create()}
            >
              {busy ? "Creating voice…" : "Create voice"}
            </Button>
          </div>
        </details>
      )}
      {voices.some((v) => v.status !== "ready") && (
        <ul className="text-xs">
          {voices
            .filter((v) => v.status !== "ready")
            .map((v) => (
              <li key={v.id}>
                {v.name}:{" "}
                {v.status === "unknown" ? "creation needs checking" : v.status}
              </li>
            ))}
        </ul>
      )}
      {available && (
        <Button
          type="button"
          variant="outline"
          disabled={busy}
          onClick={() => void load()}
        >
          Refresh saved voices
        </Button>
      )}
      {notice && (
        <p role="status" className="text-sm">
          {notice}
        </p>
      )}
    </div>
  );
}
