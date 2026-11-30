import type { NextRequest } from "next/server";
import { getJournalInsights } from "@/server/queries/journal";
import type { ImpactMetricKey } from "@/server/queries/types";
import { json, session } from "../../_lib";

/** Behaviour insights against one metric (`?m=recovery|hrv|sleep`, default recovery), as JSON. */
export async function GET(req: NextRequest) {
  const s = await session(req);
  if (s instanceof Response) return s;
  const m = req.nextUrl.searchParams.get("m");
  const metric: ImpactMetricKey = m === "hrv" || m === "sleep" ? m : "recovery";
  return json(await getJournalInsights(metric, s.ctx));
}
