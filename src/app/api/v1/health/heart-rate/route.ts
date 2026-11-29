import { getHeartRate } from "@/server/queries/health";
import { dayRoute } from "../../_lib";

/** The day's heart rate, its zones and resting heart rate (`?d=YYYY-MM-DD`, default today), as JSON. */
export const GET = dayRoute(getHeartRate);
