import type { NextRequest } from "next/server";
import { getAuth } from "@/server/auth";
import { NATIVE_COOKIE, NATIVE_MAX_AGE, nativePage } from "@/server/native";

/**
 * The first page of the native app's web sheet: `?next=` (one of NATIVE_PAGES) and, from a signed-in app, `?token=`
 * from POST /api/v1/handoff. The token becomes the sheet's session cookie, and the pulse-native cookie marks the
 * sheet, so the flow ends back in the app (/native/done). 400 on an unknown page or a used or expired token.
 */
export async function GET(req: NextRequest) {
  const next = nativePage(req.nextUrl.searchParams.get("next"));
  if (!next) return new Response("Unknown page", { status: 400 });
  const res = new Response(null, { status: 303, headers: { Location: next, "cache-control": "no-store" } });
  const token = req.nextUrl.searchParams.get("token");
  if (token) {
    const verified = await getAuth()
      .api.verifyOneTimeToken({ body: { token }, headers: req.headers, asResponse: true })
      .catch(() => null);
    if (!verified?.ok) return new Response("This link has expired. Go back to the app and try again.", { status: 400 });
    for (const c of verified.headers.getSetCookie()) res.headers.append("set-cookie", c);
  }
  const secure = req.nextUrl.protocol === "https:" ? "; Secure" : "";
  res.headers.append("set-cookie", `${NATIVE_COOKIE}=1; Path=/; Max-Age=${NATIVE_MAX_AGE}; HttpOnly; SameSite=Lax${secure}`);
  return res;
}
