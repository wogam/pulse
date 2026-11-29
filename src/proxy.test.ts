import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import { config, proxy } from "./proxy";

const go = (path: string, cookie?: string) => {
  const res = proxy(new NextRequest(`http://pulse:3000${path}`, { headers: cookie ? { cookie } : {} }));
  return res ? new URL(res.headers.get("location")!, "http://pulse:3000").pathname : "pass";
};
const SESSION = "better-auth.session_token=abc.def";

describe("proxy", () => {
  it("signed out: every screen goes to /login; the signed-out pages and /logout pass", () => {
    for (const p of ["/", "/settings", "/onboarding", "/strain/2026-10-01"]) expect(go(p), p).toBe("/login");
    for (const p of ["/login", "/login/demo", "/signup", "/forgot", "/logout"]) expect(go(p), p).toBe("pass");
    expect(go("/loginx")).toBe("/login");
  });

  it("signed out: the JSON API gets a JSON 401 instead of a redirect; with a cookie it passes", async () => {
    const res = proxy(new NextRequest("http://pulse:3000/api/v1/home?d=2026-10-01"))!;
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "signed_out" });
    for (const p of ["/api/v1/me", "/api/v1/home", "/api/v1/trends"]) expect(go(p, SESSION), p).toBe("pass");
    expect(new RegExp(`^${config.matcher[0]}$`).test("/api/v1/home")).toBe(true); // still gated
  });

  it("with a session cookie (plain or __Secure-) everything passes; the pages check the session themselves", () => {
    for (const c of [SESSION, `__Secure-${SESSION}`]) for (const p of ["/", "/settings", "/login", "/signup"]) expect(go(p, c), p).toBe("pass");
  });

  it("the native sheet: /native/* is open; with its cookie, Home and Settings back from Google end at /native/done", () => {
    for (const p of ["/native/open", "/native/done"]) expect(go(p), p).toBe("pass");
    const sheet = `${SESSION}; pulse-native=1`;
    expect(go("/", sheet)).toBe("/native/done");
    const res = proxy(new NextRequest("http://pulse:3000/settings?oauth=connected", { headers: { cookie: sheet } }))!;
    // Absolute and on the request's own host: Next refuses a relative Location from the proxy.
    expect(res.headers.get("location")).toBe("http://pulse:3000/native/done?oauth=connected");
    for (const p of ["/settings", "/onboarding", "/signup", "/strain/2026-10-01"]) expect(go(p, sheet), p).toBe("pass");
    expect(go("/", "pulse-native=1")).toBe("/login"); // no session: the sign-in gate as usual
  });

  it("the matcher leaves better-auth, Google's redirect, the health check, build assets and public files open", () => {
    const re = new RegExp(`^${config.matcher[0]}$`);
    for (const p of ["/api/auth/sign-in/email", "/oauth/callback", "/oauth/start", "/healthz", "/_next/static/x.js", "/icon.svg", "/manifest.webmanifest", "/icons/oauth-logo-120.png", "/sw.js", "/offline.html", "/splash/apple-splash-dark-1179-2556.png", "/screenshots/phone-home.webp", "/.well-known/assetlinks.json"])
      expect(re.test(p), p).toBe(false);
    for (const p of ["/", "/settings", "/login", "/onboarding", "/strain/2026-10-01", "/activity/a.b", "/metric/x.json"]) expect(re.test(p), p).toBe(true);
  });
});
