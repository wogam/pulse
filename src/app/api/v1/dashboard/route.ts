// Home › My Dashboard's editor for native clients. GET: the metrics shown now, in order, and the catalogue by group
// (Home's `dashboard.empty` marks the ones with no data yet). PUT `{ keys }`: save the chosen metrics in order.
import { DASHBOARD_GROUPS, DASHBOARD_METRICS } from "@/lib/dashboard";
import { dashboardDefault, dashboardKeys } from "@/server/queries/home";
import { saveDashboardFor } from "@/server/writes/dashboard";
import { ctxRoute, writeRoute } from "../_lib";

export const GET = ctxRoute(async (ctx) => ({
  keys: await dashboardKeys(ctx.db, ctx.userId),
  defaults: await dashboardDefault(ctx.db, ctx.userId),
  groups: DASHBOARD_GROUPS.map((g) => ({ ...g, items: DASHBOARD_METRICS.filter((m) => m.group === g.key).map(({ key, label }) => ({ key, label })) })),
}));

export const PUT = writeRoute((userId, input) => saveDashboardFor(userId, input as { keys: string[] }));
