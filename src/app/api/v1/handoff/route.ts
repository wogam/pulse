import type { NextRequest } from "next/server";
import { getAuth, requestUser } from "@/server/auth";
import { nativePage } from "@/server/native";
import { apiError, json } from "../_lib";

/**
 * Opens a web page in the native app's sheet already signed in: `{ next }` (one of NATIVE_PAGES) answers
 * `{ path: "/native/open?next=…&token=…" }`, with a one-time token for this session (3 minutes, one use). Works
 * before onboarding, since onboarding is one of the pages. 400 on an unknown page.
 */
export async function POST(req: NextRequest) {
  const user = await requestUser(req);
  if (!user) return apiError(401, "signed_out");
  const body = (await req.json().catch(() => null)) as { next?: unknown } | null;
  const next = nativePage(typeof body?.next === "string" ? body.next : null);
  if (!next) return apiError(400, "invalid_page");
  const { token } = await getAuth().api.generateOneTimeToken({ headers: req.headers });
  return json({ path: `/native/open?${new URLSearchParams({ next, token })}` });
}
