import { getStress } from "@/server/queries/health";
import { dayRoute } from "../../_lib";

/** Stress Monitor: the gauge, the day's line and time at each level (`?d=YYYY-MM-DD`, default today), as JSON. */
export const GET = dayRoute(getStress);
