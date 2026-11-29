import { getHealthspan } from "@/server/queries/health";
import { dayRoute } from "../../_lib";

/** Healthspan: Pulse Age, Pace of Aging and its contributors (`?d=YYYY-MM-DD`, default today), as JSON. */
export const GET = dayRoute(getHealthspan);
