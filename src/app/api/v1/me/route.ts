import type { NextRequest } from "next/server";
import { getShellStatus } from "@/server/queries/settings";
import { requestSync } from "@/server/worker";
import { json, session } from "../_lib";

/**
 * The signed-in user and their shell status (sync and import progress). Like /status, it nudges the worker: a
 * native app checks in here on launch and resume, and the worker's gates make repeated calls free.
 */
export async function GET(req: NextRequest) {
  const s = await session(req);
  if (s instanceof Response) return s;
  requestSync({ userId: s.user.userId });
  return json({ user: s.user, status: await getShellStatus(s.ctx) });
}
