import type { NextRequest } from "next/server";
import { ACTIVITY_PAGE_DAYS, getActivities } from "@/server/queries/activities";
import { json, session } from "../_lib";

/** Workouts by day (`?days=` how far back, in whole pages of ACTIVITY_PAGE_DAYS, as the page reads it), as JSON. */
export async function GET(req: NextRequest) {
  const s = await session(req);
  if (s instanceof Response) return s;
  const pages = Math.min(120, Math.max(1, Math.round(Number(req.nextUrl.searchParams.get("days")) / ACTIVITY_PAGE_DAYS) || 1));
  return json(await getActivities(pages * ACTIVITY_PAGE_DAYS, s.ctx));
}
