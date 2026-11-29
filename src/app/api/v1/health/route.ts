import { getHealthHub } from "@/server/queries/health";
import { ctxRoute } from "../_lib";

/** The Health hub (Healthspan, Health Monitor, Stress, Fitness and heart-rate cards) as JSON. */
export const GET = ctxRoute(getHealthHub);
