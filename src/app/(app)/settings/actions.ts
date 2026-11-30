"use server";
// Settings actions. Disconnect Google (spec §7.14): revoke every permission at Google and forget the user's grant;
// their stored health data stays on this server. (Change password and delete account are better-auth client calls.)
import { currentUser, SIGNED_OUT } from "@/server/auth";
import type { ActionResult } from "@/server/actions/journal";
import { disconnectGoogleFor } from "@/server/writes/settings";

export async function disconnectGoogle(): Promise<ActionResult> {
  const user = await currentUser();
  if (!user) return SIGNED_OUT;
  return disconnectGoogleFor(user.userId);
}
