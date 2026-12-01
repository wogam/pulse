import type { NextRequest } from "next/server";
import { signOutEverywhereFor } from "@/server/writes/admin";
import { result } from "../../../../_lib";
import { adminSession, idOf } from "../../../_admin";

/** Signs another account out on every device; answers `{ sessions }`, how many ended. */
export async function POST(req: NextRequest, route: { params: Promise<{ id: string }> }) {
  const s = await adminSession(req);
  if (s instanceof Response) return s;
  const r = await signOutEverywhereFor(s.user, await idOf(route));
  return result(r.ok ? { ok: true, data: { sessions: r.data } } : r);
}
