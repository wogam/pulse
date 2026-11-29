import type { NextRequest } from "next/server";
import { parseOffset, parseTrendRange } from "@/lib/trend";
import { dayOf } from "@/server/queries/common";
import { getTrendView, isTrendViewKey } from "@/server/queries/trendView";
import { json, notFound, param, session, type Params } from "../../_lib";

/** One metric's Trend View (`?d=` end day, `?r=w|m|6m`, `?p=` periods back), as JSON. 404 on an unknown key. */
export async function GET(req: NextRequest, route: Params<"key">) {
  const s = await session(req);
  if (s instanceof Response) return s;
  const key = await param(route, "key");
  if (!isTrendViewKey(key)) return notFound();
  const sp = req.nextUrl.searchParams;
  const { d } = dayOf(s.ctx, sp.get("d"));
  return json(await getTrendView(key, d, parseTrendRange(sp.get("r") ?? undefined), parseOffset(sp.get("p") ?? undefined), s.ctx));
}
