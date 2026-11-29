import type { NextRequest } from "next/server";
import { getNap } from "@/server/queries/sleep";
import { json, notFound, param, session, type Params } from "../../_lib";

/** One nap's detail, as JSON. 404 for an unknown id or a main sleep. */
export async function GET(req: NextRequest, route: Params<"id">) {
  const s = await session(req);
  if (s instanceof Response) return s;
  const vm = await getNap(await param(route, "id"), s.ctx);
  return vm ? json(vm) : notFound();
}
