import { expect, it } from "vitest";
import { isSameOriginVoiceRequest } from "./request-origin";
const publicOrigin = "https://preview--canvas.netlify.app";
function request(
  origin: string | null,
  host?: string,
  extra?: Record<string, string>,
) {
  return new Request("https://first-request--canvas.netlify.app/api/voice", {
    method: "PATCH",
    headers: {
      ...(origin === null ? {} : { origin }),
      ...(host ? { host } : {}),
      ...extra,
    },
  });
}
it("uses the current host when Next retained an earlier request's hostname", () => {
  expect(
    isSameOriginVoiceRequest(
      request(publicOrigin, "preview--canvas.netlify.app"),
    ),
  ).toBe(true);
});
it.each([
  "https://other--canvas.netlify.app",
  "http://preview--canvas.netlify.app",
  "null",
  null,
])("rejects a foreign, downgraded or absent origin: %s", (origin) => {
  expect(
    isSameOriginVoiceRequest(request(origin, "preview--canvas.netlify.app")),
  ).toBe(false);
});
it("does not trust a forged forwarded host", () => {
  expect(
    isSameOriginVoiceRequest(
      request("https://evil.test", "preview--canvas.netlify.app", {
        "x-forwarded-host": "evil.test",
      }),
    ),
  ).toBe(false);
});
it.each([
  "user@preview--canvas.netlify.app",
  "preview--canvas.netlify.app/path",
  "preview--canvas.netlify.app?query=1",
])("rejects a malformed Host: %s", (host) => {
  expect(isSameOriginVoiceRequest(request(publicOrigin, host))).toBe(false);
});
it("supports a direct local request without a Host header", () => {
  expect(
    isSameOriginVoiceRequest(
      new Request("http://localhost:3000/api/voice", {
        headers: { origin: "http://localhost:3000" },
      }),
    ),
  ).toBe(true);
});

it("keeps origin diagnostics free of paths, query strings and credentials", async () => {
  const { voiceOriginDiagnostics } = await import("./request-origin");
  const result = voiceOriginDiagnostics(
    new Request("https://internal.test/private?token=secret", {
      headers: {
        origin: "https://user:password@public.test/path?key=secret",
        host: "public.test",
      },
    }),
  );
  expect(result).toEqual({
    browserOrigin: "https://public.test",
    reconstructedOrigin: "https://internal.test",
    hostOrigin: "https://public.test",
  });
});
