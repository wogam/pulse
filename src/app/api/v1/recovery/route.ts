import { getRecovery } from "@/server/queries/recovery";
import { dayRoute } from "../_lib";

/** The signed-in user's recovery screen (`?d=YYYY-MM-DD`, default today) as JSON. The handler checks the session itself. */
export const GET = dayRoute(getRecovery);
