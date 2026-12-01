import type { NextRequest } from "next/server";
import { resetPasswordFor } from "@/server/writes/admin";
import { result } from "../../../../_lib";
import { adminSession, idOf } from "../../../_admin";

/** Owners only: a temporary password for another account, which is signed out everywhere; answers `{ password }`, shown once. */
export async function POST(req: NextRequest, route: { params: Promise<{ id: string }> }) {
  const s = await adminSession(req);
  if (s instanceof Response) return s;
  const r = await resetPasswordFor(s.user, await idOf(route));
  return result(r.ok ? { ok: true, data: { password: r.data } } : r);
}
