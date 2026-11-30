import type { NextRequest } from "next/server";
import { getCalendarMonth, MONTH } from "@/server/queries/calendar";
import { apiError, json, session } from "../_lib";

/** The calendar panel's month (`?month=YYYY-MM`): Recovery, Strain and Sleep for each day. 400 on a bad month. */
export async function GET(req: NextRequest) {
  const s = await session(req);
  if (s instanceof Response) return s;
  const month = req.nextUrl.searchParams.get("month") ?? "";
  if (!MONTH.test(month)) return apiError(400, "invalid_month");
  return json(await getCalendarMonth(month, s.ctx));
}
