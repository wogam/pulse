import type { NextRequest } from "next/server";
import { getTrends, TREND_METRICS, type TrendMetricKey } from "@/server/queries/trends";
import { apiError, json, session } from "../_lib";

/** One metric's trends (`?metric=`, one of TREND_METRICS' keys; default recovery) as JSON. 400 on an unknown metric. */
export async function GET(req: NextRequest) {
  const s = await session(req);
  if (s instanceof Response) return s;
  const raw = req.nextUrl.searchParams.get("metric") ?? "recovery";
  const metric = TREND_METRICS.find((m) => m.key === raw)?.key;
  if (!metric) return apiError(400, "invalid_metric");
  return json(await getTrends(metric satisfies TrendMetricKey, s.ctx));
}
