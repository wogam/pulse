import type { NextRequest } from "next/server";
import { createInviteFor } from "@/server/writes/admin";
import { body, result } from "../../_lib";
import { adminSession } from "../_admin";

/** Admin › Invites: `{ label }` makes a one-time link; answers `{ token }`, shown once (`/signup?invite=<token>`). */
export async function POST(req: NextRequest) {
  const s = await adminSession(req);
  if (s instanceof Response) return s;
  const b = ((await body(req)) ?? {}) as { label?: unknown };
  const r = await createInviteFor(s.user, b.label);
  return result(r.ok ? { ok: true, data: { token: r.data } } : r);
}
