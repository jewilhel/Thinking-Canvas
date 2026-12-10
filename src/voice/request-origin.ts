/** Next's Netlify handler can retain the first request's hostname in request.url.
 * Host belongs to the current HTTP request; do not use caller-supplied forwarded
 * host headers or accept arbitrary sibling preview domains for this CSRF check.
 */
export function isSameOriginVoiceRequest(request: Request): boolean {
  try {
    const url = new URL(request.url);
    const host = request.headers.get("host");
    const target = host ? new URL(`${url.protocol}//${host}`) : url;
    if (
      host &&
      (target.username ||
        target.password ||
        target.pathname !== "/" ||
        target.search ||
        target.hash)
    )
      return false;
    return request.headers.get("origin") === target.origin;
  } catch {
    return false;
  }
}

/** Public origins only, never paths, credentials, cookies or payloads. */
export function voiceOriginDiagnostics(request: Request) {
  const originOnly = (value: string | null) => {
    try {
      return value ? new URL(value).origin : null;
    } catch {
      return null;
    }
  };
  return {
    browserOrigin: originOnly(request.headers.get("origin")),
    reconstructedOrigin: originOnly(request.url),
    hostOrigin: originOnly(
      `${new URL(request.url).protocol}//${request.headers.get("host") ?? ""}`,
    ),
  };
}
