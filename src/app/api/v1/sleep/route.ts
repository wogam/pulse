import { getSleep } from "@/server/queries/sleep";
import { dayRoute } from "../_lib";

/** The signed-in user's sleep screen (`?d=YYYY-MM-DD`, default today) as JSON. The handler checks the session itself. */
export const GET = dayRoute(getSleep);
