import { getStrain } from "@/server/queries/strain";
import { dayRoute } from "../_lib";

/** The signed-in user's strain screen (`?d=YYYY-MM-DD`, default today) as JSON. The handler checks the session itself. */
export const GET = dayRoute(getStrain);
