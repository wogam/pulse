import { ingestApple } from "@/server/sources/apple/ingest";
import { requestSync } from "@/server/worker";
import { healthRoute } from "../_lib";

/** A batch of HealthKit objects and deleted UUIDs: stored, Fitbit's gaps filled from it, then a rescore without a pull. */
export const POST = healthRoute(async (userId, body) => {
  const r = await ingestApple(userId, body);
  if (r.ok && r.data.days.length) requestSync({ userId, force: true, pull: false });
  return r;
});
