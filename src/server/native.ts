// The native app's web sheet (ASWebAuthenticationSession): what the app can't do itself, sign-up, onboarding and
// Connect Google, runs on the web in a private browser sheet. The app hands its session to the sheet with a one-time
// token (/native/open), and the sheet hands one back when the flow ends (/native/done → pulsenative://done), so
// nobody signs in twice. No Next imports, so the proxy and the tests can use it.

/** Set by /native/open on the sheet's browser: the flow ends in the app, not on the web's Home or Settings. */
export const NATIVE_COOKIE = "pulse-native";
/** The URL scheme the app's sheet waits for. */
export const NATIVE_SCHEME = "pulsenative";
/** Long enough to sign up, fill in the profile and go through Google's consent. */
export const NATIVE_MAX_AGE = 30 * 60;

/** The only pages a sheet may open: a fixed list, so /native/open can't be turned into an open redirect. */
export const NATIVE_PAGES = ["/signup", "/login", "/onboarding", "/oauth/start", "/settings"] as const;

/** `next` if it is one of NATIVE_PAGES (with its own query kept, for /oauth/start?switch=1), else null. */
export function nativePage(next: string | null): string | null {
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.includes("\\")) return null;
  const url = new URL(next, "http://x");
  if (url.origin !== "http://x" || !(NATIVE_PAGES as readonly string[]).includes(url.pathname)) return null;
  return url.pathname + url.search;
}

/** Where a sheet's flow is over: Home (after sign-in, sign-up or onboarding) and Settings back from Google. */
export function nativeEnd(path: string, search: URLSearchParams): string | null {
  if (path === "/") return "/native/done";
  if (path === "/settings" && search.has("oauth")) return `/native/done?oauth=${encodeURIComponent(search.get("oauth") ?? "")}`;
  return null;
}
