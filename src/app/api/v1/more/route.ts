import type { NextRequest } from "next/server";
import { coachAccess } from "@/server/coach/store";
import { getMore } from "@/server/queries/settings";
import { json, session } from "../_lib";

/** More `/more`: the latest reports, behaviours shown, versions, and whether the Coach settings row shows, as JSON. */
export async function GET(req: NextRequest) {
  const s = await session(req);
  if (s instanceof Response) return s;
  const [vm, coach] = await Promise.all([getMore(s.ctx), coachAccess(s.ctx.db, s.user.userId)]);
  return json({ ...vm, coach: Boolean(coach) });
}
