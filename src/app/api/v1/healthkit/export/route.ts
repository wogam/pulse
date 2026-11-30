import { exportApple } from "@/server/sources/apple/export";
import { healthRoute } from "../_lib";

/** Google's data for each changed (kind, day) in a range of at most 31 days, for the app to write into HealthKit. */
export const POST = healthRoute((userId, body) => exportApple(userId, body));
