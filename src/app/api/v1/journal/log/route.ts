import { getLog } from "@/server/queries/log";
import { logFor, type LogInput } from "@/server/logging";
import { dayRoute, writeRoute } from "../../_lib";

/** Journal's Log for a day (`?d=YYYY-MM-DD`, default today): water, food, body, mood, symptoms and the week, as JSON. */
export const GET = dayRoute(getLog);

/** Logs water, food, weight, mood, symptoms, or (female profiles) a period or ovulation test; answers `{ demo }`. */
export const POST = writeRoute((userId, input) => logFor(userId, input as LogInput));
