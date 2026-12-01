import type { NextRequest } from "next/server";
import { setCoachModeFor, setSignupModeFor } from "@/server/writes/admin";
import { body, result } from "../../_lib";
import { adminSession } from "../_admin";

/** Admin › Access: `{ signup }` (invite, open, closed) and/or `{ coach }` (off, everyone, chosen). Applies at once. */
export async function PUT(req: NextRequest) {
  const s = await adminSession(req);
  if (s instanceof Response) return s;
  const b = ((await body(req)) ?? {}) as { signup?: unknown; coach?: unknown };
  if (b.signup !== undefined) {
    const r = await setSignupModeFor(s.user, b.signup);
    if (!r.ok) return result(r);
  }
  if (b.coach !== undefined) return result(await setCoachModeFor(s.user, b.coach));
  return result({ ok: true, data: undefined });
}
