import { getFitness } from "@/server/queries/health";
import { ctxRoute } from "../../_lib";

/** Fitness: VO₂ max, its trend and training load, as JSON. */
export const GET = ctxRoute(getFitness);
