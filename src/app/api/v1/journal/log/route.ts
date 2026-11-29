import { getLog } from "@/server/queries/log";
import { dayRoute } from "../../_lib";

/** Journal's Log for a day (`?d=YYYY-MM-DD`, default today): water, food, body, mood, symptoms and the week, as JSON. */
export const GET = dayRoute(getLog);
