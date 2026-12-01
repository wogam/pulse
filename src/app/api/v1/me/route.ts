import type { NextRequest } from "next/server";
import { avatarSrc } from "@/server/avatar";
import { coachAccess } from "@/server/coach/store";
import { getShellStatus } from "@/server/queries/settings";
import { requestSync } from "@/server/worker";
import { json, session } from "../_lib";

/**
 * The signed-in user and their shell status (sync and import progress). Like /status, it nudges the worker: a
 * native app checks in here on launch and resume, and the worker's gates make repeated calls free. `avatar` is the
 * header's photo as the web layout passes it (`/avatar?v=` on this server, a Google URL, or null for the outline icon).
 * `coach`: this user may use the coach, so the app's round P tab opens it instead of the check-in (as the web layout).
 */
export async function GET(req: NextRequest) {
  const s = await session(req);
  if (s instanceof Response) return s;
  requestSync({ userId: s.user.userId });
  const [status, avatar, coach] = await Promise.all([getShellStatus(s.ctx), avatarSrc(s.ctx.db, s.user.userId), coachAccess(s.ctx.db, s.user.userId)]);
  return json({ user: s.user, status, avatar, coach });
}
