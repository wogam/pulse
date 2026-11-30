import { getJournal } from "@/server/queries/journal";
import { dayRoute } from "../_lib";

/** The signed-in user's journal screen (`?d=YYYY-MM-DD`, default today) as JSON. The handler checks the session itself. */
export const GET = dayRoute(getJournal);
