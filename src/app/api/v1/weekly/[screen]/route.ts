import type { NextRequest } from "next/server";
import { dayOf } from "@/server/queries/common";
import { getWeeklyTrends, WEEKLY_TRENDS } from "@/server/queries/trendView";
import { json, notFound, param, session, type Params } from "../../_lib";

/** Weekly Trends for Recovery, Sleep or Strain (`?d=` the week's last day): each metric's 7-day Trend View, as JSON. */
export async function GET(req: NextRequest, route: Params<"screen">) {
  const s = await session(req);
  if (s instanceof Response) return s;
  const screen = await param(route, "screen");
  if (!Object.hasOwn(WEEKLY_TRENDS, screen)) return notFound();
  const { d } = dayOf(s.ctx, req.nextUrl.searchParams.get("d"));
  return json(await getWeeklyTrends(WEEKLY_TRENDS[screen as keyof typeof WEEKLY_TRENDS], d, s.ctx));
}
