import type { NextRequest } from "next/server";
import { getActivity } from "@/server/queries/activity";
import { json, notFound, param, session, type Params } from "../../_lib";

/** One workout's detail, as JSON. 404 for an id that is not the user's. */
export async function GET(req: NextRequest, route: Params<"id">) {
  const s = await session(req);
  if (s instanceof Response) return s;
  const vm = await getActivity(await param(route, "id"), s.ctx);
  return vm ? json(vm) : notFound();
}
