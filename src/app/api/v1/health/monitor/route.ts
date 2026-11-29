import { getMonitor } from "@/server/queries/health";
import { dayRoute } from "../../_lib";

/** Health Monitor: the vitals against their ranges, heart rhythm and measurements (`?d=YYYY-MM-DD`, default today), as JSON. */
export const GET = dayRoute(getMonitor);
