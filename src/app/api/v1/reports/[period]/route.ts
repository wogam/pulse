import type { NextRequest } from "next/server";
import { latestReport } from "@/server/queries/home";
import { getReport } from "@/server/queries/reports";
import { json, notFound, param, session, type Params } from "../../_lib";

const WEEK = /^\d{4}-W\d{2}$/;
const MONTH = /^\d{4}-\d{2}$/;

/**
 * A weekly (`2026-W39`) or monthly (`2026-09`) report, as JSON. 404 `not_found` on a malformed period; 404 `no_data`
 * with the latest report of the same kind when the period has none (the page's "no report" state).
 */
export async function GET(req: NextRequest, route: Params<"period">) {
  const s = await session(req);
  if (s instanceof Response) return s;
  const period = await param(route, "period");
  const isWeek = WEEK.test(period);
  if (!isWeek && !MONTH.test(period)) return notFound();
  const vm = await getReport(period, s.ctx);
  if (vm) return json(vm);
  const latest = await latestReport(s.ctx, isWeek ? "week" : "month");
  return Response.json({ error: "no_data", latest }, { status: 404, headers: { "cache-control": "no-store" } });
}
