import { NextResponse, type NextRequest } from "next/server";
import { getSessionCookie } from "better-auth/cookies";
import { NATIVE_COOKIE, nativeEnd } from "@/server/native";

/** Open without a session: the signed-out pages (and /login/demo), /logout and the native sheet's /native/*. The matcher skips a few more. */
const PUBLIC = ["/login", "/signup", "/forgot", "/logout", "/native"];

/**
 * The optimistic sign-in gate: only checks that a session cookie exists (no database on every request). The (app)
 * layout checks the session for real and sends a new account to onboarding; route handlers and Server Actions check
 * it again themselves.
 */
export function proxy(req: NextRequest) {
  const path = req.nextUrl.pathname;
  const open = PUBLIC.some((p) => path === p || path.startsWith(`${p}/`));
  // A signed-in visitor on /login or /signup is sent home by the page itself, after a real session check: doing it
  // here on the cookie alone would loop an expired cookie between "/" and /login.
  if (open) return;
  if (getSessionCookie(req)) {
    // The native app's web sheet: its flow ends back in the app, not on the web's Home or Settings (src/server/native.ts).
    // A relative Location, like /logout's: an absolute one built from req.url can name another host than the sheet is
    // on (the container's address behind a tunnel, or "localhost" for 127.0.0.1), and the sheet's cookies stay behind.
    const end = req.cookies.has(NATIVE_COOKIE) && nativeEnd(path, req.nextUrl.searchParams);
    return end ? new NextResponse(null, { status: 307, headers: { Location: end } }) : undefined;
  }
  // The native clients' JSON API gets a JSON 401 it can act on, not a redirect to the sign-in page's HTML.
  if (path.startsWith("/api/v1/")) return NextResponse.json({ error: "signed_out" }, { status: 401, headers: { "cache-control": "no-store" } });
  return NextResponse.redirect(new URL("/login", req.url));
}

export const config = {
  // Open to all: better-auth's endpoints, Google's redirect (the callback validates itself), the health check, /.well-known
  // (the Android app's asset links, which Android fetches with no session), build
  // assets, and files under public/ (static extensions only, so a page path with a dot in it, /activity/a.b, is still
  // gated).
  matcher: ["/((?!api/auth/|oauth/|healthz|_next/|\\.well-known/|.*\\.(?:ico|png|jpe?g|svg|webp|webmanifest|txt|xml|html|js|css|woff2?|map)$).*)"],
};
