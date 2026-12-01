// Shared by the /api/v1/admin routes: the session, then the admin check, so a non-admin gets a 404 (as the web's
// /admin does: the dashboard's existence isn't advertised), and a dynamic route's numeric id.
import type { NextRequest } from "next/server";
import { canAdmin } from "@/server/writes/admin";
import { apiError, session } from "../_lib";

/** The signed-in admin's session, or the response to send instead (401 signed out, 404 not an admin). */
export async function adminSession(req: NextRequest) {
  const s = await session(req);
  if (s instanceof Response) return s;
  if (!(await canAdmin(s.user))) return apiError(404, "not_found");
  return s;
}

/** The route's `[id]` as a number (NaN when it isn't one; the operation answers "Unknown"). */
export const idOf = async (route: { params: Promise<{ id: string }> }) => Number((await route.params).id);
