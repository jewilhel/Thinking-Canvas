/** Only application-owned Decisions context commands use these correlation IDs. */
export function nativeContextCommandId(event: unknown): string | undefined {
  if (!event || typeof event !== "object") return;
  const e = event as {
    client_event_id?: unknown;
    error?: { client_event_id?: unknown };
  };
  const id = e.client_event_id ?? e.error?.client_event_id;
  if (
    typeof id === "string" &&
    /^native-(context|state):[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(
      id,
    )
  )
    return id;
}
