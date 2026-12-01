import type { NextRequest } from "next/server";
import { deleteAccountFor, setCoachAllowedFor, setRoleFor } from "@/server/writes/admin";
import { body, result } from "../../../_lib";
import { adminSession, idOf } from "../../_admin";

/** Admin › People › a person: `{ role }` (user, admin) and/or `{ coachAllowed }`. Owners can't be changed. */
export async function PUT(req: NextRequest, route: { params: Promise<{ id: string }> }) {
  const s = await adminSession(req);
  if (s instanceof Response) return s;
  const id = await idOf(route);
  const b = ((await body(req)) ?? {}) as { role?: unknown; coachAllowed?: unknown };
  if (b.role !== undefined) {
    const r = await setRoleFor(s.user, id, b.role);
    if (!r.ok) return result(r);
  }
  if (b.coachAllowed !== undefined) return result(await setCoachAllowedFor(s.user, id, b.coachAllowed));
  return result({ ok: true, data: undefined });
}

/** Deletes another account and all its data. An admin is made a member first. */
export async function DELETE(req: NextRequest, route: { params: Promise<{ id: string }> }) {
  const s = await adminSession(req);
  if (s instanceof Response) return s;
  return result(await deleteAccountFor(s.user, await idOf(route)));
}
