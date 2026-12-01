import type { NextRequest } from "next/server";
import { revokeInviteFor } from "@/server/writes/admin";
import { result } from "../../../_lib";
import { adminSession, idOf } from "../../_admin";

/** Revokes an unused invite, so its link stops working. */
export async function DELETE(req: NextRequest, route: { params: Promise<{ id: string }> }) {
  const s = await adminSession(req);
  if (s instanceof Response) return s;
  return result(await revokeInviteFor(s.user, await idOf(route)));
}
