import type { NextRequest } from "next/server";
import { INVITE_DAYS, isOwnerEmail, listAccounts, listInvites, signupMode } from "@/server/admin";
import { coachMode } from "@/server/coach/store";
import { json } from "../_lib";
import { adminSession } from "./_admin";

/**
 * The admin dashboard for native clients, in one read: you (and whether you're an owner, who alone can reset
 * passwords), every account (no health data; times as epoch ms), the invites, and the sign-up and coach settings.
 * Admins of a Google instance only; anyone else gets 404.
 */
export async function GET(req: NextRequest) {
  const s = await adminSession(req);
  if (s instanceof Response) return s;
  const { db } = s.ctx;
  const [accounts, invites, signup, coach] = await Promise.all([listAccounts(db), listInvites(db), signupMode(db), coachMode(db)]);
  return json({
    me: { id: s.user.userId, owner: isOwnerEmail(s.user.email) },
    accounts: accounts.map((a) => ({ ...a, createdAt: a.createdAt.getTime(), lastSeen: a.lastSeen ? new Date(a.lastSeen).getTime() : null })),
    invites,
    inviteDays: INVITE_DAYS,
    signup,
    coach,
  });
}
