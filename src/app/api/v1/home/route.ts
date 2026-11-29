import { getHome } from "@/server/queries/home";
import { dayRoute } from "../_lib";

/** The signed-in user's home screen (`?d=YYYY-MM-DD`, default today) as JSON. The handler checks the session itself. */
export const GET = dayRoute(getHome);
