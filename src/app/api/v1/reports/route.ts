import { getReportArchive } from "@/server/queries/reports";
import { ctxRoute } from "../_lib";

/** The report archive: every week and month with data, newest first, as JSON. */
export const GET = ctxRoute(getReportArchive);
