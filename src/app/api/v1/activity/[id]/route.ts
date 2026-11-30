import type { NextRequest } from "next/server";
import { coachReady } from "@/server/coach/store";
import { getActivity } from "@/server/queries/activity";
import { json, notFound, param, session, type Params } from "../../_lib";

/**
 * One workout's detail, as JSON, with `coach`: whether the coach is set up, so the app shows its take on the workout
 * in the insight's place, as the page does. 404 for an id that is not the user's.
 */
export async function GET(req: NextRequest, route: Params<"id">) {
  const s = await session(req);
  if (s instanceof Response) return s;
  const [vm, coach] = await Promise.all([getActivity(await param(route, "id"), s.ctx), coachReady(s.ctx.db, s.ctx.userId)]);
  return vm ? json({ ...vm, coach }) : notFound();
}
