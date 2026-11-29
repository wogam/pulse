import type { NextRequest } from "next/server";
import { dayOf } from "@/server/queries/common";
import { getMetricDetail, isDetailKey } from "@/server/queries/metric";
import { json, notFound, param, session, type Params } from "../../_lib";

/** One metric's detail (`?d=YYYY-MM-DD`, default today), as JSON. 404 on an unknown key. */
export async function GET(req: NextRequest, route: Params<"key">) {
  const s = await session(req);
  if (s instanceof Response) return s;
  const key = await param(route, "key");
  if (!isDetailKey(key)) return notFound();
  const { d } = dayOf(s.ctx, req.nextUrl.searchParams.get("d"));
  return json(await getMetricDetail(key, d, s.ctx));
}
