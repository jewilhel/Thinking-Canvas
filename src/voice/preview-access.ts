/** Renew with enough warning to complete sign-in before protected requests fail. */
export const VOICE_PREVIEW_ACCESS_MIN_SECONDS = 11 * 60;
export function previewAccessNeedsRenewal(headers: Headers) {
  const raw = headers.get("Netlify-Site-Protection-Expires-In");
  if (raw === null || !raw.trim()) return false;
  const seconds = Number(raw);
  return (
    Number.isFinite(seconds) &&
    seconds >= 0 &&
    seconds < VOICE_PREVIEW_ACCESS_MIN_SECONDS
  );
}
export function previewAccessRenewalUrl(origin: string, siteId?: string) {
  const url = new URL(origin);
  if (
    !url.hostname.endsWith(".netlify.app") ||
    !siteId ||
    !/^[a-f0-9-]{36}$/.test(siteId)
  )
    return undefined;
  const access = new URL("https://app.netlify.com/edge-access");
  access.searchParams.set("domain", url.hostname);
  access.searchParams.set("requested_path", "/voice-access");
  access.searchParams.set("site_id", siteId);
  return access.href;
}
export function safePreviewAccessTarget(
  value: string | undefined,
  hostname: string,
) {
  if (!value) return "/voice-access";
  try {
    const url = new URL(value);
    if (
      url.origin === "https://app.netlify.com" &&
      url.pathname === "/edge-access" &&
      url.searchParams.get("domain") === hostname &&
      url.searchParams.get("requested_path") === "/voice-access"
    )
      return url.href;
  } catch {}
  return "/voice-access";
}
