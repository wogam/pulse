import type { NextRequest } from "next/server";
import { getAuth, requestUser } from "@/server/auth";
import { getDb } from "@/server/db";
import { NATIVE_COOKIE, NATIVE_SCHEME } from "@/server/native";
import { getProfile } from "@/server/profile";

/**
 * The last page of the native app's web sheet: back to the app at pulsenative://done with a one-time token for the
 * sheet's session (the app signs in with it after a sign-up) and Google's `oauth` result when there is one. A new
 * account without a profile goes to onboarding first. Outside a sheet (no pulse-native cookie) it is just Home.
 */
export async function GET(req: NextRequest) {
  if (!req.cookies.get(NATIVE_COOKIE)) return new Response(null, { status: 303, headers: { Location: "/" } });
  const back = new URL(`${NATIVE_SCHEME}://done`);
  const oauth = req.nextUrl.searchParams.get("oauth");
  if (oauth) back.searchParams.set("oauth", oauth);
  const user = await requestUser(req);
  if (user) {
    if (!(await getProfile(getDb(), user.userId))) return new Response(null, { status: 303, headers: { Location: "/onboarding" } });
    const { token } = await getAuth().api.generateOneTimeToken({ headers: req.headers });
    back.searchParams.set("token", token);
  }
  const res = new Response(null, { status: 303, headers: { Location: back.toString(), "cache-control": "no-store" } });
  res.headers.append("set-cookie", `${NATIVE_COOKIE}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax`);
  return res;
}
